import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingSource, BookingStatus } from '@prisma/client';
import { AvailabilityService } from '../availability/availability.service';
import { SlotsQuery } from '../availability/dto/availability.dto';
import { BookingsService } from '../bookings/bookings.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import {
  bookingWindow,
  canSelfManage,
  portalOpen,
  type PortalSettings,
  type PortalSubscription,
} from './booking-rules';
import { PublicBookingDto, PublicRescheduleDto } from './dto/public.dto';

const businessSelect = {
  id: true,
  name: true,
  slug: true,
  category: true,
  description: true,
  phone: true,
  address: true,
  logoUrl: true,
  bannerUrl: true,
  brandColor: true,
  timezone: true,
  currency: true,
  onlineBookingEnabled: true,
  minAdvanceMinutes: true,
  maxAdvanceDays: true,
  cancellationWindowMinutes: true,
} as const;

/**
 * Portal público de reservas: sin autenticación, identificado por el slug del
 * negocio o por el token privado de cada reserva. Solo expone datos públicos.
 */
@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly bookings: BookingsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly payments: PaymentsService,
  ) {}

  async profile(slug: string) {
    const business = await this.findBusiness(slug);
    const where = { businessId: business.id, active: true };
    // Solo se ofrecen profesionales y recursos que tienen horario cargado.
    const hasRules = { rules: { some: {} } };
    const [services, staff, resources] = await Promise.all([
      this.prisma.service.findMany({
        where,
        select: {
          id: true,
          name: true,
          description: true,
          durationMinutes: true,
          priceCents: true,
          depositCents: true,
          staff: { where: { active: true }, select: { id: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.staff.findMany({
        where: { ...where, ...hasRules },
        select: { id: true, displayName: true, nickname: true, photoUrl: true },
        orderBy: { displayName: 'asc' },
      }),
      this.prisma.resource.findMany({
        where: { ...where, ...hasRules },
        select: { id: true, name: true, type: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const pay = await this.payments.requirementResolver(business.id);
    return {
      business: {
        name: business.name,
        slug: business.slug,
        category: business.category,
        description: business.description,
        phone: business.phone,
        address: business.address,
        logoUrl: business.logoUrl,
        bannerUrl: business.bannerUrl,
        brandColor: business.brandColor,
        timezone: business.timezone,
        currency: business.currency,
        minAdvanceMinutes: business.minAdvanceMinutes,
        maxAdvanceDays: business.maxAdvanceDays,
        cancellationWindowMinutes: business.cancellationWindowMinutes,
        open: this.isOpen(business),
        paymentHoldMinutes: pay.holdMinutes,
      },
      services: services.map(({ staff: s, ...rest }) => ({
        ...rest,
        staffIds: s.map((x) => x.id),
        // Qué se paga online al reservar este servicio (null = no se cobra).
        onlinePayment: pay.requirementFor(rest),
      })),
      staff,
      resources,
    };
  }

  async slots(slug: string, query: SlotsQuery) {
    const business = await this.openBusiness(slug);
    return this.availability.slots(
      business.id,
      { ...query, stepMinutes: undefined },
      bookingWindow(business),
    );
  }

  /**
   * Reserva desde el portal. Si el servicio requiere seña o pago total, el turno
   * queda PENDING (reservado) hasta que el proveedor confirme el pago.
   */
  async book(slug: string, { customer, ...dto }: PublicBookingDto) {
    const business = await this.openBusiness(slug);
    const service = await this.prisma.service.findFirst({
      where: { id: dto.serviceId, businessId: business.id, active: true },
      select: { priceCents: true, depositCents: true },
    });
    if (!service) throw new NotFoundException('Servicio inexistente');
    const requirement = (
      await this.payments.requirementResolver(business.id)
    ).requirementFor(service);

    const booking = await this.bookings.create(
      business.id,
      { ...dto, customer },
      {
        source: BookingSource.PORTAL,
        window: bookingWindow(business),
        status: requirement ? BookingStatus.PENDING : BookingStatus.CONFIRMED,
      },
    );
    if (!requirement)
      return { manageToken: booking.manageToken!, payment: null };

    const payment = await this.payments.startCheckout(booking.id, requirement);
    return {
      manageToken: booking.manageToken!,
      payment: {
        kind: payment.kind,
        amountCents: payment.amountCents,
        expiresAt: payment.expiresAt,
        checkoutUrl: payment.checkoutUrl,
      },
    };
  }

  async getByToken(token: string) {
    const { booking, business } = await this.findByToken(token);
    return {
      id: booking.id,
      status: booking.status,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      service: booking.service,
      staff: booking.staff,
      resource: booking.resource,
      customer: { firstName: booking.customer.firstName },
      business: {
        name: business.name,
        slug: business.slug,
        timezone: business.timezone,
        phone: business.phone,
        address: business.address,
        cancellationWindowMinutes: business.cancellationWindowMinutes,
        maxAdvanceDays: business.maxAdvanceDays,
      },
      canManage: this.canManage(booking, business),
      payment: this.publicPayment(booking.payments[0]),
    };
  }

  /** Estado del cobro online visible para el cliente (sin datos del proveedor). */
  private publicPayment(
    p:
      | {
          kind: string;
          status: string;
          amountCents: number;
          currency: string;
          expiresAt: Date;
          checkoutUrl: string | null;
        }
      | undefined,
  ) {
    if (!p) return null;
    const payable =
      (p.status === 'PENDING' || p.status === 'REJECTED') &&
      p.expiresAt > new Date();
    return {
      kind: p.kind,
      status: p.status,
      amountCents: p.amountCents,
      currency: p.currency,
      expiresAt: p.expiresAt,
      checkoutUrl: payable ? p.checkoutUrl : null,
    };
  }

  async cancelByToken(token: string) {
    const { booking, business } = await this.manageable(token);
    await this.bookings.updateStatus(business.id, booking.id, {
      status: BookingStatus.CANCELED,
    });
    return this.getByToken(token);
  }

  async rescheduleByToken(token: string, dto: PublicRescheduleDto) {
    const { booking, business } = await this.manageable(token);
    if (!this.isOpen(business)) {
      throw new ForbiddenException(
        'El negocio no está tomando reservas online',
      );
    }
    await this.bookings.reschedule(
      business.id,
      booking.id,
      dto,
      bookingWindow(business),
    );
    return this.getByToken(token);
  }

  private isOpen(
    business: PortalSettings & { subscription: PortalSubscription },
  ) {
    return portalOpen(business, business.subscription);
  }

  /** Agrega el estado de la suscripción al día (aplicando vencimientos pendientes). */
  private async withSubscription<T extends { id: string }>(business: T) {
    const { status, plan } = await this.subscriptions.current(business.id);
    return { ...business, subscription: { status, features: plan.features } };
  }

  private canManage(
    booking: { status: BookingStatus; startsAt: Date },
    business: Parameters<typeof canSelfManage>[0],
  ) {
    const active =
      booking.status === BookingStatus.PENDING ||
      booking.status === BookingStatus.CONFIRMED;
    return active && canSelfManage(business, booking.startsAt);
  }

  private async findBusiness(slug: string) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: businessSelect,
    });
    if (!business) throw new NotFoundException('Negocio inexistente');
    return this.withSubscription(business);
  }

  private async openBusiness(slug: string) {
    const business = await this.findBusiness(slug);
    if (!this.isOpen(business)) {
      throw new ForbiddenException(
        'El negocio no está tomando reservas online',
      );
    }
    return business;
  }

  private async findByToken(token: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { manageToken: token },
      include: {
        service: { select: { id: true, name: true, durationMinutes: true } },
        staff: { select: { id: true, displayName: true } },
        resource: { select: { id: true, name: true } },
        customer: { select: { firstName: true } },
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        business: { select: businessSelect },
      },
    });
    if (!booking) throw new NotFoundException('Reserva inexistente');
    return {
      booking,
      business: await this.withSubscription(booking.business),
    };
  }

  private async manageable(token: string) {
    const found = await this.findByToken(token);
    if (!this.canManage(found.booking, found.business)) {
      throw new ForbiddenException(
        'Este turno ya no se puede modificar online. Comunicate con el negocio.',
      );
    }
    return found;
  }
}
