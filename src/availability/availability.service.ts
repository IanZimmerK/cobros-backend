import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBlockDto,
  RangeQuery,
  ReplaceRulesDto,
  SlotsQuery,
  TargetQuery,
} from './dto/availability.dto';
import { ScheduleService } from './schedule.service';
import { computeSlots } from './slots';
import { zonedToUtc } from './zoned-time';

const DAY_MINUTES = 24 * 60;

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  async listRules(businessId: string, query: TargetQuery) {
    const target = await this.schedule.resolveTarget(businessId, query);
    return this.schedule.rules(businessId, target);
  }

  /** Reemplaza el horario semanal completo del profesional o recurso. */
  async replaceRules(businessId: string, { rules, ...query }: ReplaceRulesDto) {
    const target = await this.schedule.resolveTarget(businessId, query);
    for (const r of rules) {
      if (r.endMinute <= r.startMinute) {
        throw new BadRequestException(
          'Cada franja debe terminar después de empezar',
        );
      }
    }
    assertNoOverlap(rules);
    await this.prisma.$transaction([
      this.prisma.availabilityRule.deleteMany({
        where: { businessId, ...target },
      }),
      this.prisma.availabilityRule.createMany({
        data: rules.map((r) => ({ ...r, ...target, businessId })),
      }),
    ]);
    return this.schedule.rules(businessId, target);
  }

  listBlocks(businessId: string, range: RangeQuery) {
    return this.prisma.timeBlock.findMany({
      where: {
        businessId,
        startsAt: { lt: new Date(range.to) },
        endsAt: { gt: new Date(range.from) },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  /** Sin staffId ni resourceId, el bloqueo aplica a todo el negocio (p. ej. feriado). */
  async createBlock(
    businessId: string,
    { startsAt, endsAt, reason, ...query }: CreateBlockDto,
  ) {
    const target =
      query.staffId || query.resourceId
        ? await this.schedule.resolveTarget(businessId, query)
        : {};
    const start = new Date(startsAt);
    const end = new Date(endsAt);
    if (end <= start)
      throw new BadRequestException(
        'El bloqueo debe terminar después de empezar',
      );
    return this.prisma.timeBlock.create({
      data: { businessId, ...target, startsAt: start, endsAt: end, reason },
    });
  }

  async deleteBlock(businessId: string, id: string) {
    const { count } = await this.prisma.timeBlock.deleteMany({
      where: { id, businessId },
    });
    if (!count) throw new NotFoundException();
  }

  async slots(
    businessId: string,
    { serviceId, date, stepMinutes, ...query }: SlotsQuery,
    window: { notBefore?: Date; notAfter?: Date } = {},
  ) {
    const target = await this.schedule.resolveTarget(businessId, query);
    const service = await this.prisma.service.findFirst({
      where: { id: serviceId, businessId, active: true },
      select: { durationMinutes: true },
    });
    if (!service) throw new NotFoundException('Servicio inexistente');

    const { timezone: timeZone, slotStepMinutes } =
      await this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { timezone: true, slotStepMinutes: true },
      });
    const dayStart = zonedToUtc(date, 0, timeZone);
    const dayEnd = zonedToUtc(date, DAY_MINUTES, timeZone);
    const [rules, busy] = await Promise.all([
      this.schedule.rules(businessId, target),
      this.schedule.busy(businessId, target, dayStart, dayEnd),
    ]);

    const slots = computeSlots({
      date,
      timeZone,
      durationMinutes: service.durationMinutes,
      stepMinutes: stepMinutes ?? slotStepMinutes ?? undefined,
      rules,
      busy,
      notBefore: window.notBefore ?? new Date(),
    }).filter((s) => !window.notAfter || s <= window.notAfter);
    return { date, timeZone, durationMinutes: service.durationMinutes, slots };
  }
}

function assertNoOverlap(rules: ReplaceRulesDto['rules']) {
  const sorted = [...rules].sort(
    (a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute,
  );
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    if (
      prev.weekday === sorted[i].weekday &&
      sorted[i].startMinute < prev.endMinute
    ) {
      throw new BadRequestException('Hay franjas superpuestas en el mismo día');
    }
  }
}
