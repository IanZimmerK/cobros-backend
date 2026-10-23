import { BadRequestException, Injectable } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';
import { localDateOf, zonedToUtc } from '../availability/zoned-time';
import { totalsByMethod } from '../cash/cash.service';
import { PrismaService } from '../prisma/prisma.service';
import { localDates, offeredMinutes, ratio } from './metrics-math';

const MAX_RANGE_DAYS = 366;
/** Estados que ocupan agenda (para la ocupación). */
const OCCUPYING: BookingStatus[] = [
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'PENDING',
];

/** Métricas básicas del panel: reservas, ocupación, cancelaciones e ingresos. */
@Injectable()
export class MetricsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(businessId: string, from: string, to: string) {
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
    const start = zonedToUtc(from, 0, timezone);
    const end = zonedToUtc(to, 24 * 60, timezone);

    const [bookings, movements, rules, blocks, newCustomers] =
      await Promise.all([
        this.prisma.booking.findMany({
          where: { businessId, startsAt: { gte: start, lt: end } },
          select: {
            status: true,
            source: true,
            startsAt: true,
            endsAt: true,
            service: { select: { id: true, name: true } },
          },
        }),
        this.prisma.cashMovement.findMany({
          where: { businessId, createdAt: { gte: start, lt: end } },
          select: {
            type: true,
            method: true,
            amountCents: true,
            createdAt: true,
          },
        }),
        this.prisma.availabilityRule.findMany({
          where: {
            businessId,
            OR: [{ staff: { active: true } }, { resource: { active: true } }],
          },
          select: {
            weekday: true,
            startMinute: true,
            endMinute: true,
            staffId: true,
            resourceId: true,
          },
        }),
        this.prisma.timeBlock.findMany({
          where: { businessId, startsAt: { lt: end }, endsAt: { gt: start } },
        }),
        this.prisma.customer.count({
          where: { businessId, createdAt: { gte: start, lt: end } },
        }),
      ]);

    const byStatus = Object.fromEntries(
      (
        [
          'PENDING',
          'CONFIRMED',
          'COMPLETED',
          'NO_SHOW',
          'CANCELED',
        ] as BookingStatus[]
      ).map((s) => [s, bookings.filter((b) => b.status === s).length]),
    ) as Record<BookingStatus, number>;

    const bookedMinutes = bookings
      .filter((b) => OCCUPYING.includes(b.status))
      .reduce(
        (m, b) => m + (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000,
        0,
      );
    // Ocupación real: cada agenda con sus bloqueos y los del negocio entero (feriados).
    const targets = new Set(rules.map((r) => r.staffId ?? `r:${r.resourceId}`));
    let offered = 0;
    for (const key of targets) {
      const isStaff = !key.startsWith('r:');
      const id = isStaff ? key : key.slice(2);
      offered += offeredMinutes(
        dates,
        rules.filter((r) => (isStaff ? r.staffId : r.resourceId) === id),
        blocks
          .filter(
            (b) =>
              (isStaff ? b.staffId : b.resourceId) === id ||
              (!b.staffId && !b.resourceId),
          )
          .map((b) => ({ start: b.startsAt, end: b.endsAt })),
        timezone,
      );
    }

    const totals = totalsByMethod(movements);
    const revenueCents = Object.values(totals).reduce(
      (a, b) => a + (b ?? 0),
      0,
    );

    const services = new Map<string, { name: string; bookings: number }>();
    for (const b of bookings) {
      if (b.status === 'CANCELED') continue;
      const s = services.get(b.service.id) ?? {
        name: b.service.name,
        bookings: 0,
      };
      s.bookings++;
      services.set(b.service.id, s);
    }

    const daily = new Map(
      dates.map((d) => [d, { date: d, bookings: 0, revenueCents: 0 }]),
    );
    for (const b of bookings) {
      if (b.status === 'CANCELED') continue;
      const day = daily.get(localDateOf(b.startsAt, timezone));
      if (day) day.bookings++;
    }
    for (const m of movements) {
      const day = daily.get(localDateOf(m.createdAt, timezone));
      if (day)
        day.revenueCents +=
          m.type === 'INCOME' ? m.amountCents : -m.amountCents;
    }

    const attended = byStatus.COMPLETED + byStatus.NO_SHOW;
    return {
      range: { from, to, timezone },
      bookings: {
        total: bookings.length,
        byStatus,
        online: bookings.filter((b) => b.source === 'PORTAL').length,
        cancellationRate: ratio(byStatus.CANCELED, bookings.length),
        noShowRate: ratio(byStatus.NO_SHOW, attended),
      },
      occupancy: {
        bookedMinutes: Math.round(bookedMinutes),
        offeredMinutes: offered,
        rate: ratio(bookedMinutes, offered),
      },
      revenue: { totalCents: revenueCents, byMethod: totals },
      newCustomers,
      topServices: [...services.values()]
        .sort((a, b) => b.bookings - a.bookings)
        .slice(0, 5),
      daily: [...daily.values()],
    };
  }
}
