import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WebhookStatus } from '@prisma/client';
import { addCycle } from '../billing/periods';
import { ConnectionsService } from '../payments/connections.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { BusinessesQuery, ExtendTrialDto, SetStatusDto } from './dto/admin.dto';

const DAY = 86_400_000;
const PAGE_SIZE = 25;

/** Panel central (Super Admin): visión comercial, soporte y monitoreo. */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly connections: ConnectionsService,
  ) {}

  async overview() {
    const now = new Date();
    const monthAgo = new Date(now.getTime() - 30 * DAY);
    const [
      byStatus,
      activeSubs,
      trialsEnding,
      newBusinesses,
      invoices,
      failedWebhooks,
      failedNotifications,
      brokenConnections,
    ] = await Promise.all([
      this.prisma.businessSubscription.groupBy({
        by: ['status'],
        _count: true,
      }),
      this.prisma.businessSubscription.findMany({
        where: { status: 'active' },
        select: {
          billingCycle: true,
          plan: { select: { monthlyPriceCents: true, yearlyPriceCents: true } },
        },
      }),
      this.prisma.businessSubscription.count({
        where: {
          status: 'trialing',
          trialEndsAt: { gte: now, lt: new Date(now.getTime() + 7 * DAY) },
        },
      }),
      this.prisma.business.count({ where: { createdAt: { gte: monthAgo } } }),
      this.prisma.subscriptionInvoice.groupBy({
        by: ['status'],
        where: { createdAt: { gte: monthAgo } },
        _count: true,
        _sum: { amountCents: true },
      }),
      this.prisma.webhookEvent.count({ where: { status: 'FAILED' } }),
      this.prisma.notification.count({ where: { status: 'FAILED' } }),
      this.prisma.merchantPaymentConnection.count({
        where: { status: 'ERROR' },
      }),
    ]);
    // MRR: suscripciones activas normalizadas a un mes (las anuales /12).
    const mrrCents = activeSubs.reduce(
      (t, s) =>
        t +
        (s.billingCycle === 'YEARLY'
          ? Math.round(s.plan.yearlyPriceCents / 12)
          : s.plan.monthlyPriceCents),
      0,
    );
    const inv = (status: string) => invoices.find((i) => i.status === status);
    return {
      businesses: {
        total: byStatus.reduce((t, s) => t + s._count, 0),
        byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
        newLast30Days: newBusinesses,
        trialsEndingIn7Days: trialsEnding,
      },
      mrrCents,
      invoicesLast30Days: {
        paidCents: inv('PAID')?._sum.amountCents ?? 0,
        paidCount: inv('PAID')?._count ?? 0,
        failedCount: inv('FAILED')?._count ?? 0,
      },
      health: { failedWebhooks, failedNotifications, brokenConnections },
    };
  }

  async businesses({ q, status, page = 1 }: BusinessesQuery) {
    const term = q?.trim();
    const where: Prisma.BusinessWhereInput = {
      ...(term && {
        OR: [
          { name: { contains: term, mode: Prisma.QueryMode.insensitive } },
          { slug: { contains: term, mode: Prisma.QueryMode.insensitive } },
          {
            members: {
              some: {
                role: 'OWNER',
                user: {
                  email: { contains: term, mode: Prisma.QueryMode.insensitive },
                },
              },
            },
          },
        ],
      }),
      ...(status && { subscription: { status } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.business.count({ where }),
      this.prisma.business.findMany({
        where,
        select: {
          id: true,
          name: true,
          slug: true,
          category: true,
          createdAt: true,
          subscription: {
            select: {
              status: true,
              trialEndsAt: true,
              currentPeriodEnd: true,
              plan: { select: { name: true } },
            },
          },
          members: {
            where: { role: 'OWNER' },
            select: { user: { select: { email: true } } },
            take: 1,
          },
          _count: { select: { members: true, bookings: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    return {
      total,
      page,
      pageSize: PAGE_SIZE,
      rows: rows.map(({ members, _count, ...b }) => ({
        ...b,
        ownerEmail: members[0]?.user.email ?? null,
        members: _count.members,
        bookings: _count.bookings,
      })),
    };
  }

  /** Detalle para soporte: nunca expone tokens ni datos de los clientes finales. */
  async business(id: string) {
    const business = await this.prisma.business.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        category: true,
        phone: true,
        createdAt: true,
        onlineBookingEnabled: true,
        onlinePaymentMode: true,
        members: {
          select: {
            role: true,
            user: { select: { email: true, firstName: true, lastName: true } },
          },
        },
        _count: {
          select: {
            customers: true,
            staff: true,
            bookings: true,
            branches: true,
          },
        },
      },
    });
    if (!business) throw new NotFoundException('Negocio inexistente');
    const since = new Date(Date.now() - 30 * DAY);
    const [subscription, payments, bookings30d, audit] = await Promise.all([
      this.subscriptions.summary(id),
      this.connections.status(id),
      this.prisma.booking.count({
        where: { businessId: id, createdAt: { gte: since } },
      }),
      this.prisma.auditLog.findMany({
        where: { businessId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    return {
      ...business,
      subscription,
      paymentConnection: payments,
      bookingsLast30Days: bookings30d,
      audit,
    };
  }

  /** Soporte: extender la prueba (p. ej. un comercio que necesita más tiempo para evaluar). */
  async extendTrial(id: string, adminId: string, dto: ExtendTrialDto) {
    const sub = await this.subscriptions.current(id);
    if (
      sub.currentPeriodEnd ||
      !['trialing', 'past_due', 'suspended'].includes(sub.status)
    ) {
      throw new BadRequestException(
        'Solo se puede extender la prueba de una empresa que todavía no pagó',
      );
    }
    const base =
      sub.trialEndsAt && sub.trialEndsAt > new Date()
        ? sub.trialEndsAt
        : new Date();
    const trialEndsAt = new Date(base.getTime() + dto.days * DAY);
    await this.prisma.$transaction([
      this.prisma.businessSubscription.update({
        where: { id: sub.id },
        data: { status: 'trialing', trialEndsAt, suspendedAt: null },
      }),
      this.prisma.billingEvent.create({
        data: {
          subscriptionId: sub.id,
          type: 'trial_extended',
          fromStatus: sub.status,
          toStatus: 'trialing',
          actorUserId: adminId,
          metadata: {
            days: dto.days,
            trialEndsAt: trialEndsAt.toISOString(),
            reason: dto.reason,
          },
        },
      }),
      this.audit(id, adminId, 'subscription.trial_extended', sub.id, {
        days: dto.days,
        reason: dto.reason,
      }),
    ]);
    return this.business(id);
  }

  /** Soporte: forzar un estado (bonificar meses, suspender por fraude, dar de baja). */
  async setStatus(id: string, adminId: string, dto: SetStatusDto) {
    const sub = await this.subscriptions.current(id);
    if (sub.status === dto.status && dto.status !== 'active') {
      throw new BadRequestException('La suscripción ya está en ese estado');
    }
    const now = new Date();
    const data: Prisma.BusinessSubscriptionUpdateInput =
      dto.status === 'active'
        ? {
            status: 'active',
            currentPeriodStart: now,
            currentPeriodEnd: addMonths(now, dto.months ?? 1),
            suspendedAt: null,
            canceledAt: null,
          }
        : dto.status === 'suspended'
          ? { status: 'suspended', suspendedAt: now }
          : { status: 'canceled', canceledAt: now };
    await this.prisma.$transaction([
      this.prisma.businessSubscription.update({ where: { id: sub.id }, data }),
      this.prisma.billingEvent.create({
        data: {
          subscriptionId: sub.id,
          type: 'status_overridden',
          fromStatus: sub.status,
          toStatus: dto.status,
          actorUserId: adminId,
          metadata: {
            reason: dto.reason,
            ...(dto.months && { months: dto.months }),
          },
        },
      }),
      this.audit(id, adminId, 'subscription.status_overridden', sub.id, {
        from: sub.status,
        to: dto.status,
        months: dto.months ?? null,
        reason: dto.reason,
      }),
    ]);
    return this.business(id);
  }

  webhooks(status: WebhookStatus = 'FAILED') {
    return this.prisma.webhookEvent.findMany({
      where: { status },
      select: {
        id: true,
        provider: true,
        topic: true,
        resourceId: true,
        status: true,
        attempts: true,
        lastError: true,
        receivedAt: true,
        processedAt: true,
      },
      orderBy: { receivedAt: 'desc' },
      take: 100,
    });
  }

  /** Vuelve a habilitar los reintentos automáticos (corren cada 5 minutos). */
  async retryWebhook(id: string, adminId: string) {
    const { count } = await this.prisma.webhookEvent.updateMany({
      where: { id, status: 'FAILED' },
      data: { attempts: 0, lastError: null },
    });
    if (!count)
      throw new NotFoundException('No hay un webhook fallido con ese id');
    await this.audit(null, adminId, 'webhook.retry_requested', id, {});
    return { queued: true };
  }

  auditLog(businessId?: string) {
    return this.prisma.auditLog.findMany({
      where: businessId ? { businessId } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  private audit(
    businessId: string | null,
    userId: string,
    action: string,
    entityId: string,
    metadata: Prisma.InputJsonObject,
  ) {
    return this.prisma.auditLog.create({
      data: {
        businessId,
        userId,
        action,
        entity: action.split('.')[0],
        entityId,
        metadata,
      },
    });
  }
}

function addMonths(date: Date, months: number) {
  let d = date;
  for (let i = 0; i < months; i++) d = addCycle(d, 'MONTHLY');
  return d;
}
