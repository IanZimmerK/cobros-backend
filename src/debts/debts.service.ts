import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DebtSource, Prisma } from '@prisma/client';
import {
  candidateRange,
  pickExpectedCents,
} from '../collections/unique-amount';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDebtDto, ListDebtsQuery } from './dto/debt.dto';

const OPEN_STATUSES = ['OPEN', 'PARTIAL'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Fecha YYYY-MM-DD como Date a medianoche UTC (columnas DATE). */
function toDate(day: string) {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Hoy en la zona horaria del negocio, como Date a medianoche UTC. */
export function todayIn(timezone: string, now = new Date()) {
  return toDate(now.toLocaleDateString('en-CA', { timeZone: timezone }));
}

@Injectable()
export class DebtsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(
    businessId: string,
    userId: string,
    dto: CreateDebtDto,
    options: { source?: DebtSource; defaultTermDays?: number } = {},
  ) {
    const [business, customer] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { timezone: true },
      }),
      this.prisma.customer.findFirst({
        where: { id: dto.customerId, businessId },
        select: { id: true, paymentTermDays: true },
      }),
    ]);
    if (!customer) throw new NotFoundException('Cliente inexistente');

    const issuedAt = dto.issuedAt
      ? toDate(dto.issuedAt)
      : todayIn(business.timezone);
    const dueDate = dto.dueDate
      ? toDate(dto.dueDate)
      : new Date(
          issuedAt.getTime() +
            (customer.paymentTermDays ?? options.defaultTermDays ?? 0) * DAY_MS,
        );
    if (dueDate < issuedAt)
      throw new BadRequestException(
        'El vencimiento no puede ser anterior a la emisión',
      );

    // Dos altas simultáneas pueden elegir el mismo monto: el índice único
    // parcial rechaza la segunda y se reintenta con el siguiente libre.
    for (let attempt = 1; ; attempt++) {
      const expectedCents = await this.nextExpectedCents(
        businessId,
        dto.amountCents,
      );
      try {
        return await this.prisma.debt.create({
          data: {
            businessId,
            customerId: customer.id,
            concept: dto.concept.trim(),
            amountCents: dto.amountCents,
            expectedCents,
            issuedAt,
            dueDate,
            externalRef: dto.externalRef,
            notes: dto.notes,
            source: options.source ?? 'MANUAL',
            createdById: userId,
          },
        });
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002' &&
          attempt < MAX_ATTEMPTS
        )
          continue;
        throw e;
      }
    }
  }

  /** Monto único libre para este importe entre las deudas abiertas del negocio. */
  private async nextExpectedCents(businessId: string, amountCents: number) {
    const [from, to] = candidateRange(amountCents);
    const open = await this.prisma.debt.findMany({
      where: {
        businessId,
        status: { in: [...OPEN_STATUSES] },
        expectedCents: { gte: from, lte: to },
      },
      select: { expectedCents: true },
    });
    try {
      return pickExpectedCents(
        amountCents,
        new Set(open.map((d) => d.expectedCents)),
      );
    } catch {
      throw new ConflictException(
        'Hay demasiadas deudas abiertas por el mismo importe',
      );
    }
  }

  async list(businessId: string, query: ListDebtsQuery) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const where: Prisma.DebtWhereInput = {
      businessId,
      ...(query.customerId && { customerId: query.customerId }),
      ...(query.status && { status: query.status }),
      ...(query.open && { status: { in: [...OPEN_STATUSES] } }),
      ...(query.overdue && {
        status: { in: [...OPEN_STATUSES] },
        dueDate: { lt: todayIn(business.timezone) },
      }),
    };
    return this.prisma.debt.findMany({
      where,
      include: {
        customer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
  }

  /** Totales para el panel: lo que se debe y lo vencido, en centavos y cantidad. */
  async summary(businessId: string) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const open = { businessId, status: { in: [...OPEN_STATUSES] } };
    const [all, overdue] = await Promise.all([
      this.prisma.debt.aggregate({
        where: open,
        _sum: { expectedCents: true, paidCents: true },
        _count: true,
      }),
      this.prisma.debt.aggregate({
        where: { ...open, dueDate: { lt: todayIn(business.timezone) } },
        _sum: { expectedCents: true, paidCents: true },
        _count: true,
      }),
    ]);
    const balance = (a: typeof all) =>
      (a._sum.expectedCents ?? 0) - (a._sum.paidCents ?? 0);
    return {
      openCents: balance(all),
      openCount: all._count,
      overdueCents: balance(overdue),
      overdueCount: overdue._count,
    };
  }

  async detail(businessId: string, id: string) {
    const debt = await this.prisma.debt.findFirst({
      where: { id, businessId },
      include: {
        customer: {
          select: { id: true, firstName: true, lastName: true, phone: true },
        },
        allocations: {
          where: { reversedAt: null },
          orderBy: { createdAt: 'asc' },
          include: {
            payment: {
              select: {
                id: true,
                source: true,
                amountCents: true,
                receivedAt: true,
              },
            },
          },
        },
      },
    });
    if (!debt) throw new NotFoundException('Deuda inexistente');
    return debt;
  }

  /**
   * Anula una deuda sin pagos. Libera su monto único. Una deuda con pagos
   * imputados se anula deshaciendo antes las imputaciones.
   */
  async cancel(
    businessId: string,
    userId: string,
    id: string,
    reason?: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const debt = await tx.debt.findFirst({ where: { id, businessId } });
      if (!debt) throw new NotFoundException('Deuda inexistente');
      if (debt.status === 'CANCELED') return debt;
      if (debt.paidCents > 0)
        throw new ConflictException(
          'La deuda tiene pagos imputados: deshacelos antes de anularla',
        );
      const canceled = await tx.debt.update({
        where: { id },
        data: { status: 'CANCELED', canceledAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          action: 'debt.cancel',
          entity: 'debt',
          entityId: id,
          metadata: { reason: reason ?? null, amountCents: debt.amountCents },
        },
      });
      return canceled;
    });
    await this.notifications.cancelPendingForDebt(id, 'Se anuló la deuda');
    return result;
  }
}
