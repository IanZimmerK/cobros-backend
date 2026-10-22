import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Interval, WeeklyWindow } from './slots';

export interface Target {
  staffId?: string;
  resourceId?: string;
}

export const ACTIVE_BOOKING: BookingStatus[] = [
  BookingStatus.PENDING,
  BookingStatus.CONFIRMED,
];

/** Acceso a la agenda de un profesional o recurso, siempre dentro del tenant. */
@Injectable()
export class ScheduleService {
  constructor(private readonly prisma: PrismaService) {}

  /** Exige exactamente uno de staffId/resourceId y que pertenezca a la empresa. */
  async resolveTarget(businessId: string, target: Target): Promise<Target> {
    const { staffId, resourceId } = target;
    if (!staffId === !resourceId) {
      throw new BadRequestException('Indicá un profesional o un recurso');
    }
    const found = staffId
      ? await this.prisma.staff.count({
          where: { id: staffId, businessId, active: true },
        })
      : await this.prisma.resource.count({
          where: { id: resourceId, businessId, active: true },
        });
    if (!found)
      throw new NotFoundException(
        staffId ? 'Profesional inexistente' : 'Recurso inexistente',
      );
    return staffId ? { staffId } : { resourceId };
  }

  rules(businessId: string, target: Target): Promise<WeeklyWindow[]> {
    return this.prisma.availabilityRule.findMany({
      where: { businessId, ...target },
      select: { weekday: true, startMinute: true, endMinute: true },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    });
  }

  /** Reservas activas y bloqueos que se superponen con [from, to). */
  async busy(
    businessId: string,
    target: Target,
    from: Date,
    to: Date,
    exceptBookingId?: string,
  ): Promise<Interval[]> {
    const overlap = { startsAt: { lt: to }, endsAt: { gt: from } };
    const bookingWhere: Prisma.BookingWhereInput = {
      businessId,
      ...target,
      ...overlap,
      status: { in: ACTIVE_BOOKING },
      ...(exceptBookingId && { id: { not: exceptBookingId } }),
    };
    const [bookings, blocks] = await Promise.all([
      this.prisma.booking.findMany({
        where: bookingWhere,
        select: { startsAt: true, endsAt: true },
      }),
      this.prisma.timeBlock.findMany({
        where: {
          businessId,
          ...overlap,
          OR: [target, { staffId: null, resourceId: null }],
        },
        select: { startsAt: true, endsAt: true },
      }),
    ]);
    return [...bookings, ...blocks].map((b) => ({
      start: b.startsAt,
      end: b.endsAt,
    }));
  }

  async timezone(businessId: string) {
    const b = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    return b.timezone;
  }
}
