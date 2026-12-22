import { randomUUID } from 'node:crypto';
import { monthlyDate, splitCents } from './installments';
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

    const count = dto.installments ?? 1;
    if (count > 1) {
      const plan = randomUUID();
      const mean = dto.amountCents / count;
      for (let attempt = 1; ; attempt++) {
        try {
          return await this.prisma.$transaction(async (tx) => {
            const open = await tx.debt.findMany({
              where: {
                businessId,
                status: { in: [...OPEN_STATUSES] },
                expectedCents: {
                  gte: Math.ceil(mean - 99),
                  lte: Math.floor(mean + 99),
                },
              },
              select: { expectedCents: true },
            });
            const amounts = splitCents(
              dto.amountCents,
              count,
              new Set(open.map((d) => d.expectedCents)),
            );
            const schedule = await tx.debt.createManyAndReturn({
              data: amounts.map((amountCents, i) => ({
                businessId,
                customerId: customer.id,
                createdById: userId,
                concept:
                  dto.concept.trim() + ' · Cuota ' + (i + 1) + '/' + count,
                externalRef: dto.externalRef,
                notes: dto.notes,
                issuedAt,
                dueDate: monthlyDate(dueDate, i),
                installmentPlanId: plan,
                installmentNumber: i + 1,
                installmentCount: count,
                amountCents,
                expectedCents: amountCents,
              })),
            });
            schedule.sort(
              (a, b) => a.installmentNumber! - b.installmentNumber!,
            );
            return { ...schedule[0], schedule };
          });
        } catch (error) {
          if (
            !(error instanceof Prisma.PrismaClientKnownRequestError) ||
            error.code !== 'P2002'
          )
            throw error;
          if (attempt >= MAX_ATTEMPTS)
            throw new ConflictException('Volvé a intentar el alta de cuotas.');
        }
      }
    }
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
  private async nextExpectedCents(
    businessId: string,
    amountCents: number,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const [from, to] = candidateRange(amountCents);
    const open = await db.debt.findMany({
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

  /**
   * Cierre de mes (RF-07): por cada cliente, las deudas del mes sin pagos se
   * agrupan en una sola deuda "Resumen de <mes>" con monto único; las
   * originales quedan anuladas con referencia al resumen. Las que tienen pagos
   * parciales no se tocan.
   */
  async monthlyClose(
    businessId: string,
    userId: string,
    input: {
      period: string;
      dueDate: string;
      customerIds?: string[];
      dryRun?: boolean;
    },
  ) {
    const [y, m] = input.period.split('-').map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 1));
    const debts = await this.prisma.debt.findMany({
      where: {
        businessId,
        status: 'OPEN',
        paidCents: 0,
        source: { not: 'MONTHLY_CLOSE' },
        installmentPlanId: null,
        issuedAt: { gte: from, lt: to },
        ...(input.customerIds?.length && {
          customerId: { in: input.customerIds },
        }),
      },
      orderBy: { issuedAt: 'asc' },
      include: { customer: { select: { id: true, firstName: true } } },
    });
    const groups = new Map<string, typeof debts>();
    for (const d of debts)
      groups.set(d.customerId, [...(groups.get(d.customerId) ?? []), d]);
    const monthName = from.toLocaleDateString('es-AR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });

    const results: {
      customerId: string;
      customerName: string;
      debts: number;
      amountCents: number;
      debtId?: string;
    }[] = [];
    if (input.dryRun) {
      for (const [customerId, list] of groups)
        if (list.length >= 2)
          results.push({
            customerId,
            customerName: list[0].customer.firstName,
            debts: list.length,
            amountCents: list.reduce((a, d) => a + d.amountCents, 0),
          });
      return { period: input.period, customers: results.length, results };
    }
    return this.prisma.$transaction(
      async (tx) => {
        const ids = [...groups.values()]
          .filter((list) => list.length >= 2)
          .flat()
          .map((d) => d.id);
        if (ids.length) {
          const locked = await tx.$queryRaw<
            { id: string }[]
          >`SELECT id FROM "Debt" WHERE "businessId"=${businessId} AND id IN (${Prisma.join(ids)}) AND status='OPEN' AND "paidCents"=0 ORDER BY id FOR UPDATE`;
          if (locked.length !== ids.length)
            throw new ConflictException(
              'Las deudas cambiaron. Volvé a revisar el cierre.',
            );
        }
        for (const [customerId, list] of groups) {
          if (list.length < 2) continue; // una sola deuda no necesita resumen
          const amountCents = list.reduce((a, d) => a + d.amountCents, 0);
          const row = {
            customerId,
            customerName: list[0].customer.firstName,
            debts: list.length,
            amountCents,
          };
          if (amountCents > 2_000_000_000)
            throw new BadRequestException(
              'El resumen supera el importe máximo permitido',
            );
          const expectedCents = await this.nextExpectedCents(
            businessId,
            amountCents,
            tx,
          );
          const dueDate = toDate(input.dueDate);
          const summary = await tx.debt.create({
            data: {
              businessId,
              customerId,
              createdById: userId,
              source: 'MONTHLY_CLOSE',
              period: input.period,
              concept: `Resumen de ${monthName} (${list.length} comprobantes)`,
              amountCents,
              expectedCents,
              issuedAt: new Date(
                Math.min(to.getTime() - DAY_MS, dueDate.getTime()),
              ),
              dueDate,
              notes: list
                .map(
                  (d) =>
                    `${d.issuedAt.toISOString().slice(0, 10)} · ${d.concept} · $${(d.amountCents / 100).toFixed(2)}`,
                )
                .join('\n')
                .slice(0, 1000),
            },
          });
          await tx.auditLog.createMany({
            data: list.map((d) => ({
              businessId,
              userId,
              action: 'debt.cancel',
              entity: 'debt',
              entityId: d.id,
              metadata: {
                reason: 'Incluida en el resumen ' + summary.id,
                amountCents: d.amountCents,
              },
            })),
          });
          results.push({ ...row, debtId: summary.id });
        }
        if (ids.length) {
          await tx.debt.updateMany({
            where: { businessId, id: { in: ids } },
            data: { status: 'CANCELED', canceledAt: new Date() },
          });
          await tx.notification.updateMany({
            where: {
              businessId,
              debtId: { in: ids },
              status: 'QUEUED',
              template: { in: ['recordatorio_vencimiento', 'saldo_vencido'] },
            },
            data: {
              status: 'SKIPPED',
              lastError: 'Incluida en el cierre mensual',
            },
          });
        }
        return { period: input.period, customers: results.length, results };
      },
      { timeout: 30000 },
    );
  }

  /** Totales para el panel: lo que se debe y lo vencido, en centavos y cantidad. */
  async aging(businessId: string) {
    const { timezone } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const today = todayIn(timezone);
    const rows = await this.prisma.debt.findMany({
      where: { businessId, status: { in: [...OPEN_STATUSES] } },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        customerId: true,
        concept: true,
        externalRef: true,
        dueDate: true,
        expectedCents: true,
        paidCents: true,
        customer: { select: { firstName: true, lastName: true } },
      },
    });
    return rows.map((d) => ({
      id: d.id,
      customerId: d.customerId,
      name: [d.customer.firstName, d.customer.lastName]
        .filter(Boolean)
        .join(' '),
      concept: d.concept,
      reference: d.externalRef ?? '',
      due: d.dueDate.toISOString().slice(0, 10),
      balance: d.expectedCents - d.paidCents,
      days: Math.max(0, (today.getTime() - d.dueDate.getTime()) / DAY_MS),
    }));
  }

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
      await tx.$queryRaw`SELECT id FROM "Debt" WHERE "businessId"=${businessId} AND id=${id} FOR UPDATE`;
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
