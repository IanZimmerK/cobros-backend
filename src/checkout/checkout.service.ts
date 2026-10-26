import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CashService } from '../cash/cash.service';
import { InventoryService } from '../inventory/inventory.service';
import { assertMoneyRange } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { AddBookingItemDto, CheckoutDto } from './dto/checkout.dto';

/**
 * Cuenta del turno: el servicio reservado más lo que se agrega mientras se
 * atiende (productos del catálogo o servicios extra), menos lo ya pagado
 * (seña online o cobros parciales). Al cobrarla se registra en la caja, se
 * descuenta el stock y el turno queda completado.
 */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashService,
    private readonly inventory: InventoryService,
  ) {}

  async bill(
    businessId: string,
    bookingId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const booking = await db.booking.findFirst({
      where: { id: bookingId, businessId },
      include: {
        service: { select: { id: true, name: true, priceCents: true } },
        customer: { select: { id: true, firstName: true, lastName: true } },
        items: { orderBy: { createdAt: 'asc' } },
        cashMovements: {
          select: {
            id: true,
            type: true,
            method: true,
            amountCents: true,
            concept: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!booking) throw new NotFoundException('Reserva inexistente');
    const onAccount = await db.customerAccountEntry.aggregate({
      where: { businessId, bookingId },
      _sum: { amountCents: true },
    });

    const itemsCents = booking.items.reduce(
      (t, i) => t + i.unitPriceCents * i.quantity,
      0,
    );
    const totalCents = booking.service.priceCents + itemsCents;
    assertMoneyRange(totalCents);
    const paidCents = booking.cashMovements.reduce(
      (t, m) => t + (m.type === 'INCOME' ? m.amountCents : -m.amountCents),
      0,
    );
    const onAccountCents = onAccount._sum.amountCents ?? 0;
    return {
      bookingId: booking.id,
      status: booking.status,
      checkedOutAt: booking.checkedOutAt,
      customer: booking.customer,
      service: booking.service,
      items: booking.items,
      payments: booking.cashMovements,
      totalCents,
      paidCents,
      onAccountCents,
      dueCents: Math.max(0, totalCents - paidCents - onAccountCents),
    };
  }

  async addItem(
    businessId: string,
    bookingId: string,
    userId: string,
    dto: AddBookingItemDto,
  ) {
    if (Boolean(dto.productId) === Boolean(dto.serviceId)) {
      throw new BadRequestException('Elegí un producto o un servicio');
    }
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockOpen(tx, businessId, bookingId);
      let item;
      if (dto.productId) {
        const product = await tx.product.findFirst({
          where: { id: dto.productId, businessId, active: true },
        });
        if (!product) throw new NotFoundException('Producto inexistente');
        item = {
          kind: 'PRODUCT' as const,
          productId: product.id,
          name: product.name,
          unitPriceCents: product.priceCents,
        };
      } else {
        const service = await tx.service.findFirst({
          where: { id: dto.serviceId, businessId, active: true },
        });
        if (!service) throw new NotFoundException('Servicio inexistente');
        item = {
          kind: 'SERVICE' as const,
          serviceId: service.id,
          name: service.name,
          unitPriceCents: service.priceCents,
        };
      }
      await tx.bookingItem.create({
        data: {
          ...item,
          businessId,
          bookingId: booking.id,
          quantity: dto.quantity,
          createdById: userId,
        },
      });
    });
    return this.bill(businessId, bookingId);
  }

  async removeItem(businessId: string, bookingId: string, itemId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, businessId, bookingId);
      const { count } = await tx.bookingItem.deleteMany({
        where: { id: itemId, bookingId, businessId },
      });
      if (!count) throw new NotFoundException('Ítem inexistente');
    });
    return this.bill(businessId, bookingId);
  }

  async checkout(
    businessId: string,
    bookingId: string,
    userId: string,
    dto: CheckoutDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockOpen(tx, businessId, bookingId);
      const bill = await this.bill(businessId, bookingId, tx);
      const due = bill.dueCents;
      if (dto.amountCents && dto.amountCents > due) {
        throw new BadRequestException('El monto supera lo que falta cobrar');
      }
      const paidNow = dto.onAccount ? 0 : (dto.amountCents ?? due);
      const toAccount = due - paidNow;
      const customer = `${bill.customer.firstName} ${bill.customer.lastName}`;
      const branchId =
        booking.branchId ??
        (
          await tx.branch.findFirst({
            where: { businessId, active: true },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
        )?.id;

      let cashMovementId: string | null = null;
      if (paidNow > 0) {
        const m = await this.cash.record(tx, businessId, userId, {
          type: 'INCOME',
          method: dto.method ?? 'CASH',
          amountCents: paidNow,
          concept:
            `${bill.service.name}${bill.items.length ? ' + agregados' : ''} · ${customer}`.slice(
              0,
              160,
            ),
          bookingId,
          customerId: bill.customer.id,
        });
        cashMovementId = m.id;
      }
      if (toAccount > 0) {
        await tx.customerAccountEntry.create({
          data: {
            businessId,
            customerId: bill.customer.id,
            amountCents: toAccount,
            description: `Saldo de ${bill.service.name}`.slice(0, 160),
            bookingId,
            createdById: userId,
          },
        });
      }
      for (const item of bill.items) {
        if (item.kind !== 'PRODUCT' || !item.productId) continue;
        if (!branchId)
          throw new ConflictException('El negocio no tiene sucursales');
        await this.inventory.consume(tx, {
          businessId,
          branchId,
          productId: item.productId,
          productName: item.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          cashMovementId,
          customerId: bill.customer.id,
          userId,
          note: 'Agregado a un turno',
        });
      }
      await tx.booking.update({
        where: { id: bookingId },
        data: { status: 'COMPLETED', checkedOutAt: new Date() },
      });
    });
    return this.bill(businessId, bookingId);
  }

  /** La cuenta se puede tocar mientras el turno no se cobró ni se canceló. */
  private async lockOpen(
    db: Prisma.TransactionClient,
    businessId: string,
    bookingId: string,
  ) {
    await db.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} AND "businessId" = ${businessId} FOR UPDATE`;
    const booking = await db.booking.findFirst({
      where: { id: bookingId, businessId },
    });
    if (!booking) throw new NotFoundException('Reserva inexistente');
    if (booking.checkedOutAt) {
      throw new ConflictException('La cuenta de este turno ya se cobró');
    }
    if (booking.status === 'CANCELED' || booking.status === 'NO_SHOW') {
      throw new ConflictException('El turno está cancelado');
    }
    return booking;
  }
}
