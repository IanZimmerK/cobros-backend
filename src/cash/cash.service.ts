import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashMovement,
  CashMovementType,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CloseCashDto, CreateMovementDto, OpenCashDto } from './dto/cash.dto';

type Db = Prisma.TransactionClient | PrismaService;

export interface NewMovement {
  type: CashMovementType;
  method: PaymentMethod;
  amountCents: number;
  concept: string;
  bookingId?: string | null;
  orderId?: string | null;
  customerId?: string;
  paymentId?: string;
}

/** Efectivo esperado en la caja: apertura + ingresos − egresos en efectivo. */
export function expectedCash(
  openingCents: number,
  movements: Pick<CashMovement, 'type' | 'method' | 'amountCents'>[],
) {
  return movements
    .filter((m) => m.method === 'CASH')
    .reduce(
      (total, m) =>
        total + (m.type === 'INCOME' ? m.amountCents : -m.amountCents),
      openingCents,
    );
}

/** Totales por medio de pago (ingresos − egresos). */
export function totalsByMethod(
  movements: Pick<CashMovement, 'type' | 'method' | 'amountCents'>[],
) {
  const totals: Partial<Record<PaymentMethod, number>> = {};
  for (const m of movements) {
    totals[m.method] =
      (totals[m.method] ?? 0) +
      (m.type === 'INCOME' ? m.amountCents : -m.amountCents);
  }
  return totals;
}

@Injectable()
export class CashService {
  constructor(private readonly prisma: PrismaService) {}

  /** Caja abierta con sus movimientos y el efectivo esperado, o null. */
  async current(businessId: string) {
    const session = await this.prisma.cashSession.findFirst({
      where: { businessId, status: 'OPEN' },
      include: { movements: { orderBy: { createdAt: 'desc' } } },
    });
    if (!session) return null;
    return {
      ...session,
      expectedCents: expectedCash(session.openingCents, session.movements),
      totals: totalsByMethod(session.movements),
    };
  }

  async open(businessId: string, userId: string, dto: OpenCashDto) {
    try {
      await this.prisma.cashSession.create({
        data: {
          businessId,
          openingCents: dto.openingCents,
          openedById: userId,
        },
      });
    } catch (e) {
      // Índice único parcial: ya hay una caja abierta.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException('Ya hay una caja abierta');
      }
      throw e;
    }
    return this.current(businessId);
  }

  /** Arqueo: compara lo contado con lo esperado y cierra la caja. */
  async close(businessId: string, userId: string, dto: CloseCashDto) {
    const session = await this.current(businessId);
    if (!session) throw new BadRequestException('No hay una caja abierta');
    const { count } = await this.prisma.cashSession.updateMany({
      where: { id: session.id, status: 'OPEN' },
      data: {
        status: 'CLOSED',
        expectedCents: session.expectedCents,
        countedCents: dto.countedCents,
        differenceCents: dto.countedCents - session.expectedCents,
        closedById: userId,
        closedAt: new Date(),
        notes: dto.notes,
      },
    });
    if (!count) throw new ConflictException('La caja ya fue cerrada');
    return this.prisma.cashSession.findUniqueOrThrow({
      where: { id: session.id },
    });
  }

  sessions(businessId: string) {
    return this.prisma.cashSession.findMany({
      where: { businessId },
      orderBy: { openedAt: 'desc' },
      take: 30,
    });
  }

  /** Movimiento manual desde el panel. */
  async addManual(businessId: string, userId: string, dto: CreateMovementDto) {
    if (dto.customerId) await this.assertCustomer(businessId, dto.customerId);
    return this.record(this.prisma, businessId, userId, dto);
  }

  /**
   * Registra un movimiento. El efectivo exige una caja abierta (es lo que se
   * arquea); los demás medios quedan en la caja abierta si la hay.
   */
  async record(
    db: Db,
    businessId: string,
    userId: string | null,
    m: NewMovement,
  ) {
    const session = await db.cashSession.findFirst({
      where: { businessId, status: 'OPEN' },
      select: { id: true },
    });
    if (m.method === 'CASH' && !session) {
      throw new BadRequestException(
        'Abrí la caja para registrar movimientos en efectivo',
      );
    }
    return db.cashMovement.create({
      data: {
        businessId,
        sessionId: session?.id ?? null,
        createdById: userId,
        ...m,
      },
    });
  }

  /**
   * Cobro online aprobado o devuelto (idempotente: uno por cobro y tipo). No
   * entra en el efectivo de la caja.
   */
  async recordOnlinePayment(
    db: Db,
    payment: {
      id: string;
      businessId: string;
      bookingId: string | null;
      orderId: string | null;
      customerId: string;
      amountCents: number;
      kind: string;
    },
    type: CashMovementType,
  ) {
    const existing = await db.cashMovement.findUnique({
      where: { paymentId_type: { paymentId: payment.id, type } },
    });
    if (existing) return existing;
    return this.record(db, payment.businessId, null, {
      type,
      method: 'MERCADOPAGO',
      amountCents: payment.amountCents,
      concept: `${type === 'INCOME' ? 'Cobro online' : 'Devolución online'} (${payment.orderId ? 'pedido del catálogo' : payment.kind === 'DEPOSIT' ? 'seña' : 'total'})`,
      bookingId: payment.bookingId,
      orderId: payment.orderId,
      customerId: payment.customerId,
      paymentId: payment.id,
    });
  }

  async movements(businessId: string, from: Date, to: Date) {
    const movements = await this.prisma.cashMovement.findMany({
      where: { businessId, createdAt: { gte: from, lt: to } },
      include: {
        customer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return { movements, totals: totalsByMethod(movements) };
  }

  private async assertCustomer(businessId: string, customerId: string) {
    const found = await this.prisma.customer.count({
      where: { id: customerId, businessId },
    });
    if (!found) throw new NotFoundException('Cliente inexistente');
  }
}
