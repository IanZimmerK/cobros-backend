import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CashService } from './cash.service';
import {
  AccountAdjustmentDto,
  AccountPaymentDto,
  ChargeBookingDto,
} from './dto/cash.dto';

/** Cuenta corriente de cada cliente: cargos (deuda), pagos y ajustes. */
@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashService,
  ) {}

  async statement(businessId: string, customerId: string) {
    await this.assertCustomer(businessId, customerId);
    const entries = await this.prisma.customerAccountEntry.findMany({
      where: { businessId, customerId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return {
      balanceCents: await this.balance(businessId, customerId),
      entries,
    };
  }

  /** Saldo: positivo = el cliente debe; negativo = tiene saldo a favor. */
  async balance(businessId: string, customerId: string) {
    const { _sum } = await this.prisma.customerAccountEntry.aggregate({
      where: { businessId, customerId },
      _sum: { amountCents: true },
    });
    return _sum.amountCents ?? 0;
  }

  /** Saldos de varios clientes de una vez (listado de clientes). */
  async balances(businessId: string, customerIds: string[]) {
    const rows = await this.prisma.customerAccountEntry.groupBy({
      by: ['customerId'],
      where: { businessId, customerId: { in: customerIds } },
      _sum: { amountCents: true },
    });
    return new Map(rows.map((r) => [r.customerId, r._sum.amountCents ?? 0]));
  }

  /** El cliente paga (toda o parte de) su deuda: ingresa a la caja y descuenta el saldo. */
  async registerPayment(
    businessId: string,
    customerId: string,
    userId: string,
    dto: AccountPaymentDto,
  ) {
    const customer = await this.assertCustomer(businessId, customerId);
    await this.prisma.$transaction(async (tx) => {
      const movement = await this.cash.record(tx, businessId, userId, {
        type: 'INCOME',
        method: dto.method,
        amountCents: dto.amountCents,
        concept: `Pago de cuenta corriente · ${customer.firstName} ${customer.lastName}`,
        customerId,
      });
      await tx.customerAccountEntry.create({
        data: {
          businessId,
          customerId,
          amountCents: -dto.amountCents,
          description: 'Pago',
          cashMovementId: movement.id,
          createdById: userId,
        },
      });
    });
    return this.statement(businessId, customerId);
  }

  async adjust(
    businessId: string,
    customerId: string,
    userId: string,
    dto: AccountAdjustmentDto,
  ) {
    await this.assertCustomer(businessId, customerId);
    await this.prisma.customerAccountEntry.create({
      data: {
        businessId,
        customerId,
        amountCents: dto.amountCents,
        description: dto.description,
        createdById: userId,
      },
    });
    return this.statement(businessId, customerId);
  }

  /**
   * Cobro de un turno desde la agenda: entra a la caja con el medio elegido o
   * queda como deuda en la cuenta corriente del cliente.
   */
  async chargeBooking(
    businessId: string,
    bookingId: string,
    userId: string,
    dto: ChargeBookingDto,
  ) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, businessId },
      include: {
        service: { select: { name: true } },
        customer: { select: { firstName: true, lastName: true } },
      },
    });
    if (!booking) throw new NotFoundException('Reserva inexistente');
    const concept = `${booking.service.name} · ${booking.customer.firstName} ${booking.customer.lastName}`;

    if (dto.onAccount) {
      return this.prisma.customerAccountEntry.create({
        data: {
          businessId,
          customerId: booking.customerId,
          amountCents: dto.amountCents,
          description: concept,
          bookingId,
          createdById: userId,
        },
      });
    }
    return this.cash.record(this.prisma, businessId, userId, {
      type: 'INCOME',
      method: dto.method ?? 'CASH',
      amountCents: dto.amountCents,
      concept,
      bookingId,
      customerId: booking.customerId,
    });
  }

  private async assertCustomer(businessId: string, customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, businessId },
      select: { firstName: true, lastName: true },
    });
    if (!customer) throw new NotFoundException('Cliente inexistente');
    return customer;
  }
}
