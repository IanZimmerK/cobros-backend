import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { CashService } from '../cash/cash.service';
import { InventoryService } from '../inventory/inventory.service';
import { ConnectionsService } from '../payments/connections.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { isReadOnly } from '../subscriptions/lifecycle';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CreateOrderDto, OrdersQuery, PayOrderDto } from './dto/orders.dto';

const orderInclude = {
  items: true,
  customer: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
    },
  },
} satisfies Prisma.OrderInclude;

/**
 * Catálogo online y pedidos: el cliente elige productos en la página del
 * negocio y los retira en el local, pagando ahí o con Mercado Pago. El stock
 * se descuenta al entregar el pedido.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly connections: ConnectionsService,
    private readonly payments: PaymentsService,
    private readonly cash: CashService,
    private readonly inventory: InventoryService,
  ) {}

  // ——— Público ———
  async catalog(slug: string) {
    const business = await this.shop(slug);
    if (!business.enabled) return { products: [], onlinePayment: false };
    const products = await this.prisma.product.findMany({
      where: { businessId: business.id, active: true, onlineAvailable: true },
      select: {
        id: true,
        name: true,
        description: true,
        imageUrl: true,
        priceCents: true,
        stock: { select: { quantity: true } },
      },
      orderBy: { name: 'asc' },
    });
    return {
      onlinePayment: business.onlinePayment,
      products: products.map(({ stock, ...p }) => ({
        ...p,
        inStock: stock.some((s) => s.quantity > 0),
      })),
    };
  }

  async place(slug: string, dto: CreateOrderDto) {
    const business = await this.shop(slug);
    if (!business.enabled) {
      throw new ForbiddenException('Este negocio no tiene catálogo online');
    }
    if (dto.paymentMode === 'ONLINE' && !business.onlinePayment) {
      throw new BadRequestException('Este negocio no cobra online');
    }
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: ids },
        businessId: business.id,
        active: true,
        onlineAvailable: true,
      },
      include: { stock: { select: { quantity: true } } },
    });
    if (products.length !== ids.length) {
      throw new NotFoundException('Algún producto ya no está disponible');
    }
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const item of dto.items) {
      const p = byId.get(item.productId)!;
      const available = p.stock.reduce((t, s) => t + s.quantity, 0);
      if (available < item.quantity) {
        throw new ConflictException(`No hay stock suficiente de ${p.name}`);
      }
    }
    const totalCents = dto.items.reduce(
      (t, i) => t + byId.get(i.productId)!.priceCents * i.quantity,
      0,
    );

    if (
      !Number.isSafeInteger(totalCents) ||
      totalCents <= 0 ||
      totalCents > 2_147_483_647
    ) {
      throw new BadRequestException(
        'El total del pedido está fuera del rango permitido',
      );
    }
    const email = dto.customer.email.toLowerCase();
    const order = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${business.id} FOR UPDATE`;
      // INSERT ON CONFLICT evita la carrera del upsert con update vacío.
      await tx.customer.createMany({
        data: [{ ...dto.customer, email, businessId: business.id }],
        skipDuplicates: true,
      });
      const customer = await tx.customer.findUniqueOrThrow({
        where: { businessId_email: { businessId: business.id, email } },
      });
      const last = await tx.order.aggregate({
        where: { businessId: business.id },
        _max: { number: true },
      });
      return tx.order.create({
        data: {
          businessId: business.id,
          customerId: customer.id,
          number: (last._max.number ?? 0) + 1,
          status: dto.paymentMode === 'ONLINE' ? 'PENDING_PAYMENT' : 'PLACED',
          paymentMode: dto.paymentMode,
          totalCents,
          notes: dto.notes,
          publicToken: randomBytes(18).toString('hex'),
          items: {
            create: dto.items.map((i) => ({
              productId: i.productId,
              name: byId.get(i.productId)!.name,
              quantity: i.quantity,
              unitPriceCents: byId.get(i.productId)!.priceCents,
            })),
          },
        },
      });
    });

    if (dto.paymentMode === 'IN_STORE') {
      return {
        token: order.publicToken,
        number: order.number,
        checkoutUrl: null,
      };
    }
    const payment = await this.payments.startOrderCheckout(order.id);
    return {
      token: order.publicToken,
      number: order.number,
      checkoutUrl: payment.checkoutUrl,
    };
  }

  async publicStatus(token: string) {
    const order = await this.prisma.order.findUnique({
      where: { publicToken: token },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Pedido inexistente');
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: order.businessId },
      select: {
        name: true,
        slug: true,
        address: true,
        phone: true,
        logoUrl: true,
      },
    });
    return {
      number: order.number,
      status: order.status,
      paymentMode: order.paymentMode,
      totalCents: order.totalCents,
      items: order.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
      })),
      createdAt: order.createdAt,
      business,
    };
  }

  // ——— Panel ———
  list(businessId: string, q: OrdersQuery) {
    return this.prisma.order.findMany({
      where: { businessId, ...(q.status && { status: q.status }) },
      include: orderInclude,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  /** Cobro en el local de un pedido a pagar al retirar. */
  async pay(businessId: string, id: string, userId: string, dto: PayOrderDto) {
    const order = await this.find(businessId, id);
    if (order.status !== 'PLACED') {
      throw new ConflictException('Este pedido no está pendiente de pago');
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id, businessId, status: 'PLACED' },
        data: { status: 'PAID' },
      });
      if (!count)
        throw new ConflictException('Este pedido ya cambió de estado');
      await this.cash.record(tx, businessId, userId, {
        type: 'INCOME',
        method: dto.method,
        amountCents: order.totalCents,
        concept: `Pedido #${order.number} · ${order.customer.firstName} ${order.customer.lastName}`,
        orderId: order.id,
        customerId: order.customerId,
      });
    });
    return this.find(businessId, id);
  }

  /** Entrega: descuenta el stock de la sucursal y cierra el pedido. */
  async deliver(
    businessId: string,
    id: string,
    userId: string,
    branchId?: string,
  ) {
    const order = await this.find(businessId, id);
    if (order.status !== 'PAID') {
      throw new ConflictException('Cobrá el pedido antes de entregarlo');
    }
    const branch =
      branchId ??
      (
        await this.prisma.branch.findFirst({
          where: { businessId, active: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })
      )?.id;
    if (!branch) throw new ConflictException('El negocio no tiene sucursales');
    const validBranch = await this.prisma.branch.count({
      where: { id: branch, businessId, active: true },
    });
    if (!validBranch)
      throw new NotFoundException('Sucursal inexistente o inactiva');
    const movement = await this.prisma.cashMovement.findFirst({
      where: { orderId: id, type: 'INCOME' },
      select: { id: true },
    });
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id, businessId, status: 'PAID' },
        data: {
          status: 'DELIVERED',
          deliveredAt: new Date(),
          branchId: branch,
        },
      });
      if (!count)
        throw new ConflictException('Este pedido ya cambió de estado');
      for (const item of order.items) {
        await this.inventory.consume(tx, {
          businessId,
          branchId: branch,
          productId: item.productId,
          productName: item.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          cashMovementId: movement?.id,
          customerId: order.customerId,
          userId,
          note: `Pedido online #${order.number}`,
        });
      }
    });
    return this.find(businessId, id);
  }

  async cancel(businessId: string, id: string) {
    const order = await this.find(businessId, id);
    if (order.status === 'PAID' || order.status === 'DELIVERED') {
      throw new ConflictException(
        'El pedido ya se cobró: devolvé el pago antes de cancelarlo',
      );
    }
    const { count } = await this.prisma.order.updateMany({
      where: {
        id,
        businessId,
        status: { in: ['PLACED', 'PENDING_PAYMENT', 'CANCELED'] },
      },
      data: { status: 'CANCELED' },
    });
    if (!count) throw new ConflictException('Este pedido ya cambió de estado');
    return this.find(businessId, id);
  }

  private async find(businessId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, businessId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundException('Pedido inexistente');
    return order;
  }

  /** Negocio por slug y si tiene catálogo (plan con inventario y suscripción vigente). */
  private async shop(slug: string) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: { id: true, onlinePaymentMode: true },
    });
    if (!business) throw new NotFoundException('Negocio inexistente');
    const { status, plan } = await this.subscriptions.current(business.id);
    const enabled = !isReadOnly(status) && plan.features.includes('inventory');
    const onlinePayment =
      enabled &&
      plan.features.includes('online_payments') &&
      (await this.connections.isConnected(business.id));
    return { id: business.id, enabled, onlinePayment };
  }
}
