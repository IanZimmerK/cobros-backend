import { BadRequestException, Injectable } from '@nestjs/common';
import { BookingStatus, CashMovement } from '@prisma/client';
import { localDateOf, zonedToUtc } from '../availability/zoned-time';
import {
  localDates,
  offeredMinutes,
  ratio,
  Span,
} from '../metrics/metrics-math';
import { PrismaService } from '../prisma/prisma.service';

const MAX_RANGE_DAYS = 366;
const OCCUPYING: BookingStatus[] = [
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'PENDING',
];

export type GroupBy = 'day' | 'week' | 'month';
export type RevenueSource = 'services' | 'products' | 'accounts' | 'other';

const signed = (m: Pick<CashMovement, 'type' | 'amountCents'>) =>
  m.type === 'INCOME' ? m.amountCents : -m.amountCents;

/** Lunes de la semana de una fecha local "YYYY-MM-DD". */
function weekStart(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Reportes ampliados (plan con `reports`): por profesional, por servicio e ingresos. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Bookings, horarios y bloqueos de un rango, compartidos por los reportes. */
  private async context(businessId: string, from: string, to: string) {
    const { timezone } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const dates = localDates(from, to);
    if (!dates.length || dates.length > MAX_RANGE_DAYS) {
      throw new BadRequestException(
        `El rango debe tener entre 1 y ${MAX_RANGE_DAYS} días`,
      );
    }
    return {
      timezone,
      dates,
      start: zonedToUtc(from, 0, timezone),
      end: zonedToUtc(to, 24 * 60, timezone),
    };
  }

  /** Por profesional y recurso: turnos, asistencia, horas, ocupación real e ingresos. */
  async byStaff(businessId: string, from: string, to: string) {
    const { timezone, dates, start, end } = await this.context(
      businessId,
      from,
      to,
    );
    const [staff, resources, bookings, rules, blocks] = await Promise.all([
      this.prisma.staff.findMany({
        where: { businessId, active: true },
        select: { id: true, displayName: true },
      }),
      this.prisma.resource.findMany({
        where: { businessId, active: true },
        select: { id: true, name: true },
      }),
      this.prisma.booking.findMany({
        where: { businessId, startsAt: { gte: start, lt: end } },
        select: {
          staffId: true,
          resourceId: true,
          status: true,
          startsAt: true,
          endsAt: true,
          cashMovements: { select: { type: true, amountCents: true } },
        },
      }),
      this.prisma.availabilityRule.findMany({ where: { businessId } }),
      this.prisma.timeBlock.findMany({
        where: { businessId, startsAt: { lt: end }, endsAt: { gt: start } },
      }),
    ]);

    const targets = [
      ...staff.map((s) => ({
        kind: 'staff' as const,
        id: s.id,
        name: s.displayName,
      })),
      ...resources.map((r) => ({
        kind: 'resource' as const,
        id: r.id,
        name: r.name,
      })),
    ];
    return targets.map((t) => {
      const mine = bookings.filter(
        (b) => (t.kind === 'staff' ? b.staffId : b.resourceId) === t.id,
      );
      const count = (s: BookingStatus) =>
        mine.filter((b) => b.status === s).length;
      const bookedMinutes = mine
        .filter((b) => OCCUPYING.includes(b.status))
        .reduce(
          (m, b) => m + (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000,
          0,
        );
      const myRules = rules.filter(
        (r) => (t.kind === 'staff' ? r.staffId : r.resourceId) === t.id,
      );
      const myBlocks: Span[] = blocks
        .filter(
          (b) =>
            (t.kind === 'staff' ? b.staffId : b.resourceId) === t.id ||
            (!b.staffId && !b.resourceId),
        )
        .map((b) => ({ start: b.startsAt, end: b.endsAt }));
      const offered = offeredMinutes(dates, myRules, myBlocks, timezone);
      const attended = count('COMPLETED') + count('NO_SHOW');
      return {
        kind: t.kind,
        id: t.id,
        name: t.name,
        bookings: mine.length - count('CANCELED'),
        completed: count('COMPLETED'),
        noShow: count('NO_SHOW'),
        canceled: count('CANCELED'),
        noShowRate: ratio(count('NO_SHOW'), attended),
        bookedHours: Math.round((bookedMinutes / 60) * 10) / 10,
        offeredHours: Math.round((offered / 60) * 10) / 10,
        occupancy: ratio(bookedMinutes, offered),
        revenueCents: mine.reduce(
          (t2, b) => t2 + b.cashMovements.reduce((a, m) => a + signed(m), 0),
          0,
        ),
      };
    });
  }

  /** Por servicio: turnos, cancelaciones, ingresos y ticket promedio. */
  async byService(businessId: string, from: string, to: string) {
    const { start, end } = await this.context(businessId, from, to);
    const [services, bookings] = await Promise.all([
      this.prisma.service.findMany({
        where: { businessId },
        select: { id: true, name: true, priceCents: true, active: true },
      }),
      this.prisma.booking.findMany({
        where: { businessId, startsAt: { gte: start, lt: end } },
        select: {
          serviceId: true,
          status: true,
          cashMovements: { select: { type: true, amountCents: true } },
        },
      }),
    ]);
    return services
      .map((s) => {
        const mine = bookings.filter((b) => b.serviceId === s.id);
        const canceled = mine.filter((b) => b.status === 'CANCELED').length;
        const active = mine.length - canceled;
        const revenueCents = mine.reduce(
          (t, b) => t + b.cashMovements.reduce((a, m) => a + signed(m), 0),
          0,
        );
        return {
          id: s.id,
          name: s.name,
          listPriceCents: s.priceCents,
          bookings: active,
          completed: mine.filter((b) => b.status === 'COMPLETED').length,
          canceled,
          cancellationRate: ratio(canceled, mine.length),
          revenueCents,
          averageTicketCents: active ? Math.round(revenueCents / active) : 0,
        };
      })
      .filter((s) => s.bookings || s.canceled || s.revenueCents)
      .sort((a, b) => b.revenueCents - a.revenueCents);
  }

  /** Ingresos por período, medio de pago y origen (servicios, productos, cuentas, otros). */
  async revenue(
    businessId: string,
    from: string,
    to: string,
    groupBy: GroupBy,
  ) {
    const { timezone, start, end } = await this.context(businessId, from, to);
    const [movements, productMoves] = await Promise.all([
      this.prisma.cashMovement.findMany({
        where: { businessId, createdAt: { gte: start, lt: end } },
      }),
      this.prisma.inventoryMovement.findMany({
        where: {
          businessId,
          type: 'SALE',
          cashMovementId: { not: null },
          createdAt: { gte: start, lt: end },
        },
        select: { cashMovementId: true },
      }),
    ]);
    const productCash = new Set(productMoves.map((m) => m.cashMovementId));
    const accountCash = new Set(
      (
        await this.prisma.customerAccountEntry.findMany({
          where: {
            businessId,
            cashMovementId: { in: movements.map((m) => m.id) },
          },
          select: { cashMovementId: true },
        })
      ).map((e) => e.cashMovementId),
    );
    const sourceOf = (m: CashMovement): RevenueSource =>
      m.bookingId
        ? 'services'
        : productCash.has(m.id)
          ? 'products'
          : accountCash.has(m.id)
            ? 'accounts'
            : 'other';

    const periods = new Map<
      string,
      {
        period: string;
        incomeCents: number;
        expenseCents: number;
        byMethod: Record<string, number>;
        bySource: Record<string, number>;
      }
    >();
    for (const m of movements) {
      const date = localDateOf(m.createdAt, timezone);
      const key =
        groupBy === 'day'
          ? date
          : groupBy === 'week'
            ? weekStart(date)
            : date.slice(0, 7);
      const p = periods.get(key) ?? {
        period: key,
        incomeCents: 0,
        expenseCents: 0,
        byMethod: {},
        bySource: {},
      };
      if (m.type === 'INCOME') p.incomeCents += m.amountCents;
      else p.expenseCents += m.amountCents;
      p.byMethod[m.method] = (p.byMethod[m.method] ?? 0) + signed(m);
      const source = sourceOf(m);
      p.bySource[source] = (p.bySource[source] ?? 0) + signed(m);
      periods.set(key, p);
    }
    const rows = [...periods.values()].sort((a, b) =>
      a.period.localeCompare(b.period),
    );
    return {
      groupBy,
      rows: rows.map((r) => ({
        ...r,
        netCents: r.incomeCents - r.expenseCents,
      })),
      totals: {
        incomeCents: rows.reduce((t, r) => t + r.incomeCents, 0),
        expenseCents: rows.reduce((t, r) => t + r.expenseCents, 0),
        netCents: rows.reduce((t, r) => t + r.incomeCents - r.expenseCents, 0),
      },
    };
  }
}
