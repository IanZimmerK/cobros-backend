import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Booking, BookingSource, BookingStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import {
  ACTIVE_BOOKING,
  ScheduleService,
  Target,
} from '../availability/schedule.service';
import { fitsWindows, overlaps } from '../availability/slots';
import { localDateOf } from '../availability/zoned-time';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { isOverlapViolation } from './booking-conflict';
import {
  CreateBookingDto,
  ListBookingsQuery,
  RescheduleBookingDto,
  UpdateBookingStatusDto,
} from './dto/booking.dto';

const MINUTE = 60_000;

const TAKEN = 'Ese horario ya no está disponible';

/** Límites de anticipación con que se puede tomar un turno (los aplica el portal público). */
export interface BookingWindow {
  notBefore?: Date;
  notAfter?: Date;
}

export interface CreateOptions {
  source?: BookingSource;
  window?: BookingWindow;
  /** PENDING mientras espera el pago online: el turno queda reservado igual. */
  status?: BookingStatus;
}

const include = {
  service: {
    select: { id: true, name: true, durationMinutes: true, priceCents: true },
  },
  staff: { select: { id: true, displayName: true } },
  resource: { select: { id: true, name: true } },
  customer: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
    },
  },
  // Último cobro online de la reserva (seña o total), si lo hubo.
  payments: {
    select: {
      id: true,
      kind: true,
      status: true,
      amountCents: true,
      currency: true,
      paidAt: true,
      statusDetail: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
  // Cobros registrados en la caja para este turno (presenciales y online).
  cashMovements: { select: { type: true, method: true, amountCents: true } },
} satisfies Prisma.BookingInclude;

/** Transiciones de estado permitidas desde cada estado. */
const TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING: [BookingStatus.CONFIRMED, BookingStatus.CANCELED],
  CONFIRMED: [
    BookingStatus.CANCELED,
    BookingStatus.COMPLETED,
    BookingStatus.NO_SHOW,
  ],
  CANCELED: [],
  COMPLETED: [],
  NO_SHOW: [],
};

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
    private readonly notifications: NotificationsService,
  ) {}

  list(
    businessId: string,
    { from, to, staffId, resourceId }: ListBookingsQuery,
  ) {
    return this.prisma.booking.findMany({
      where: {
        businessId,
        startsAt: { lt: new Date(to) },
        endsAt: { gt: new Date(from) },
        ...(staffId && { staffId }),
        ...(resourceId && { resourceId }),
      },
      include,
      orderBy: { startsAt: 'asc' },
    });
  }

  async create(
    businessId: string,
    dto: CreateBookingDto,
    {
      source = BookingSource.PANEL,
      window,
      status = BookingStatus.CONFIRMED,
    }: CreateOptions = {},
  ) {
    const target = await this.schedule.resolveTarget(businessId, dto);
    const service = await this.prisma.service.findFirst({
      where: { id: dto.serviceId, businessId, active: true },
      include: { staff: { select: { id: true } } },
    });
    if (!service) throw new NotFoundException('Servicio inexistente');
    if (
      target.staffId &&
      service.staff.length &&
      !service.staff.some((s) => s.id === target.staffId)
    ) {
      throw new BadRequestException('El profesional no ofrece este servicio');
    }

    const interval = this.interval(
      dto.startsAt,
      service.durationMinutes,
      window,
    );
    await this.assertBookable(businessId, target, interval);
    const customerId = await this.resolveCustomer(businessId, dto);

    const booking = await this.guardOverlap(() =>
      this.prisma.booking.create({
        data: {
          businessId,
          ...target,
          serviceId: service.id,
          customerId,
          startsAt: interval.start,
          endsAt: interval.end,
          status,
          source,
          manageToken: randomBytes(24).toString('base64url'),
          notes: dto.notes,
        },
        include,
      }),
    );
    // Si espera un pago, se avisa cuando se acredite.
    if (booking.status === BookingStatus.CONFIRMED) {
      await this.notifications.bookingConfirmed(booking.id);
    }
    return booking;
  }

  async reschedule(
    businessId: string,
    id: string,
    dto: RescheduleBookingDto,
    window?: BookingWindow,
  ) {
    const booking = await this.findActive(businessId, id);
    const target =
      dto.staffId || dto.resourceId
        ? await this.schedule.resolveTarget(businessId, dto)
        : ({
            staffId: booking.staffId ?? undefined,
            resourceId: booking.resourceId ?? undefined,
          } as Target);
    const duration =
      (booking.endsAt.getTime() - booking.startsAt.getTime()) / MINUTE;
    const interval = this.interval(dto.startsAt, duration, window);
    await this.assertBookable(businessId, target, interval, booking.id);

    const updated = await this.guardOverlap(() =>
      this.prisma.booking.update({
        where: { id },
        data: {
          staffId: target.staffId ?? null,
          resourceId: target.resourceId ?? null,
          startsAt: interval.start,
          endsAt: interval.end,
        },
        include,
      }),
    );
    if (updated.status === BookingStatus.CONFIRMED) {
      await this.notifications.bookingRescheduled(id);
    }
    return updated;
  }

  async updateStatus(
    businessId: string,
    id: string,
    { status }: UpdateBookingStatusDto,
  ) {
    const booking = await this.prisma.booking.findFirst({
      where: { id, businessId },
    });
    if (!booking) throw new NotFoundException();
    if (!TRANSITIONS[booking.status].includes(status)) {
      throw new BadRequestException(
        `No se puede pasar de ${booking.status} a ${status}`,
      );
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.booking.update({ where: { id }, data: { status }, include }),
      // Al cancelar, un cobro que todavía no se pagó deja de ser válido.
      ...(status === BookingStatus.CANCELED
        ? [
            this.prisma.payment.updateMany({
              where: { bookingId: id, status: { in: ['PENDING', 'REJECTED'] } },
              data: { status: 'CANCELED', statusDetail: 'booking_canceled' },
            }),
          ]
        : []),
    ]);
    if (status === BookingStatus.CANCELED)
      await this.notifications.bookingCanceled(id);
    if (status === BookingStatus.CONFIRMED)
      await this.notifications.bookingConfirmed(id);
    return updated;
  }

  private interval(
    startsAt: string,
    durationMinutes: number,
    window: BookingWindow = {},
  ) {
    const start = new Date(startsAt);
    if (start < (window.notBefore ?? new Date())) {
      throw new BadRequestException(
        window.notBefore
          ? 'Ese horario requiere más anticipación'
          : 'No se puede reservar en el pasado',
      );
    }
    if (window.notAfter && start > window.notAfter) {
      throw new BadRequestException('Todavía no se puede reservar esa fecha');
    }
    return { start, end: new Date(start.getTime() + durationMinutes * MINUTE) };
  }

  /** Validación previa amigable; la garantía final contra carreras es la constraint de Postgres. */
  private async assertBookable(
    businessId: string,
    target: Target,
    interval: { start: Date; end: Date },
    exceptBookingId?: string,
  ) {
    const timeZone = await this.schedule.timezone(businessId);
    const rules = await this.schedule.rules(businessId, target);
    if (
      !fitsWindows(
        interval,
        localDateOf(interval.start, timeZone),
        timeZone,
        rules,
      )
    ) {
      throw new BadRequestException(
        'El horario está fuera de la disponibilidad configurada',
      );
    }
    const busy = await this.schedule.busy(
      businessId,
      target,
      interval.start,
      interval.end,
      exceptBookingId,
    );
    if (busy.some((b) => overlaps(b, interval)))
      throw new ConflictException(TAKEN);
  }

  private async resolveCustomer(businessId: string, dto: CreateBookingDto) {
    if (dto.customerId) {
      const found = await this.prisma.customer.count({
        where: { id: dto.customerId, businessId },
      });
      if (!found) throw new NotFoundException('Cliente inexistente');
      return dto.customerId;
    }
    if (!dto.customer) throw new BadRequestException('Indicá el cliente');
    const email = dto.customer.email?.toLowerCase();
    const customer = email
      ? await this.prisma.customer.upsert({
          where: { businessId_email: { businessId, email } },
          update: {},
          create: { ...dto.customer, email, businessId },
        })
      : await this.prisma.customer.create({
          data: { ...dto.customer, businessId },
        });
    return customer.id;
  }

  private async findActive(businessId: string, id: string): Promise<Booking> {
    const booking = await this.prisma.booking.findFirst({
      where: { id, businessId, status: { in: ACTIVE_BOOKING } },
    });
    if (!booking)
      throw new NotFoundException('Reserva inexistente o no activa');
    return booking;
  }

  private async guardOverlap<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isOverlapViolation(error)) throw new ConflictException(TAKEN);
      throw error;
    }
  }
}
