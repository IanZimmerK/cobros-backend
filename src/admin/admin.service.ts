import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WebhookStatus } from '@prisma/client';
import { addCycle } from '../billing/periods';
import { chargeAmount, whatsappIsAddon } from '../billing/pricing';
import {
  BILLING_PROVIDER,
  type BillingProvider,
} from '../billing/providers/billing-provider';
import { ConnectionsService } from '../payments/connections.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import {
  BusinessesQuery,
  ChangePlanAdminDto,
  ExtendTrialDto,
  SetStatusDto,
  UpdatePlanDto,
  WhatsappAddonDto,
} from './dto/admin.dto';

const DAY = 86_400_000;
const PAGE_SIZE = 25;

/** Panel central (Super Admin): visión comercial, soporte y monitoreo. */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly connections: ConnectionsService,
    @Inject(BILLING_PROVIDER) private readonly billing: BillingProvider,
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
      completedTrials,
      convertedTrials,
      cancellations,
      activated,
      whatsappSent,
      receiptsRead,
    ] = await Promise.all([
      this.prisma.businessSubscription.groupBy({
        by: ['status'],
        _count: true,
      }),
      this.prisma.businessSubscription.findMany({
        where: { status: 'active' },
        select: {
          billingCycle: true,
          whatsappAddon: true,
          plan: {
            select: {
              code: true,
              name: true,
              monthlyPriceCents: true,
              yearlyPriceCents: true,
              features: true,
              whatsappAddonPriceCents: true,
            },
          },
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
      this.prisma.businessSubscription.count({
        where: { trialEndsAt: { lte: now } },
      }),
      this.prisma.businessSubscription.count({
        where: {
          trialEndsAt: { lte: now },
          invoices: { some: { status: 'PAID' } },
        },
      }),
      this.prisma.businessSubscription.count({
        where: { status: 'canceled', canceledAt: { gte: monthAgo } },
      }),
      this.prisma.business.count({
        where: { createdAt: { gte: monthAgo }, debts: { some: {} } },
      }),
      this.prisma.notification.count({
        where: {
          status: 'SENT',
          channel: 'WHATSAPP',
          createdAt: { gte: monthAgo },
        },
      }),
      this.prisma.receipt.count({ where: { createdAt: { gte: monthAgo } } }),
    ]);
    // MRR: suscripciones activas normalizadas a un mes (las anuales /12).
    const byPlan = new Map<
      string,
      { name: string; active: number; mrrCents: number }
    >();
    let mrrCents = 0;
    for (const sub of activeSubs) {
      const cents = Math.round(
        chargeAmount(sub.plan, sub.billingCycle, sub.whatsappAddon) /
          (sub.billingCycle === 'YEARLY' ? 12 : 1),
      );
      const row = byPlan.get(sub.plan.code) ?? {
        name: sub.plan.name,
        active: 0,
        mrrCents: 0,
      };
      row.active++;
      row.mrrCents += cents;
      mrrCents += cents;
      byPlan.set(sub.plan.code, row);
    }
    const inv = (status: string) => invoices.find((i) => i.status === status);
    return {
      businesses: {
        total: byStatus.reduce((t, s) => t + s._count, 0),
        byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
        newLast30Days: newBusinesses,
        trialsEndingIn7Days: trialsEnding,
      },
      mrrCents,
      metrics: {
        completedTrials,
        convertedTrials,
        cancellations,
        activated,
        whatsappSent,
        receiptsRead,
        plans: [...byPlan.values()],
      },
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
          _count: { select: { members: true, customers: true } },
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
        customers: _count.customers,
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
        members: {
          select: {
            role: true,
            user: { select: { email: true, firstName: true, lastName: true } },
          },
        },
        _count: {
          select: {
            customers: true,
          },
        },
      },
    });
    if (!business) throw new NotFoundException('Negocio inexistente');
    const [subscription, payments, audit] = await Promise.all([
      this.subscriptions.summary(id),
      this.connections.status(id),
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

  /**
   * Soporte: cambiar el plan en el momento (subir o bajar, Enterprise incluido),
   * sin cobro de por medio. Si hay débito automático se ajusta su monto. Los
   * cupos excedidos no lo impiden: soporte decide (el negocio verá los límites).
   */
  async changePlan(id: string, adminId: string, dto: ChangePlanAdminDto) {
    const sub = await this.subscriptions.current(id);
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { code: dto.planCode, active: true },
    });
    if (!plan) throw new NotFoundException('Plan inexistente');
    if (plan.code.startsWith('flex-'))
      throw new BadRequestException('Usá el configurador de módulos.');
    if (plan.id === sub.planId) {
      throw new BadRequestException('La empresa ya está en ese plan');
    }
    if (sub.providerSubscriptionId && plan.monthlyPriceCents > 0) {
      await this.billing.updateAmount(
        sub.providerSubscriptionId,
        chargeAmount(plan, sub.billingCycle, sub.whatsappAddon),
      );
    }
    await this.prisma.$transaction([
      this.prisma.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: plan.id, scheduledPlanId: null },
      }),
      this.prisma.billingEvent.create({
        data: {
          subscriptionId: sub.id,
          type: 'plan_changed',
          actorUserId: adminId,
          metadata: {
            from: sub.plan.code,
            to: plan.code,
            by: 'support',
            reason: dto.reason,
          },
        },
      }),
      this.audit(id, adminId, 'subscription.plan_changed', sub.id, {
        from: sub.plan.code,
        to: plan.code,
        reason: dto.reason,
      }),
    ]);
    return this.business(id);
  }

  /** Todos los planes (también los inactivos) con cuántas empresas los usan. */
  async plans() {
    const [plans, counts] = await Promise.all([
      this.prisma.subscriptionPlan.findMany({
        where: { NOT: { code: { startsWith: 'flex-' } } },
        orderBy: { tier: 'asc' },
      }),
      this.prisma.businessSubscription.groupBy({
        by: ['planId'],
        where: { status: { in: ['trialing', 'active', 'past_due'] } },
        _count: true,
      }),
    ]);
    return plans.map((p) => ({
      ...p,
      subscribers: counts.find((c) => c.planId === p.id)?._count ?? 0,
    }));
  }

  /**
   * Edita un plan. Los precios nuevos rigen para las próximas altas y cobros;
   * con `updateDebits` también se ajustan los débitos automáticos vigentes.
   */
  async updatePlan(code: string, adminId: string, dto: UpdatePlanDto) {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code },
    });
    if (!plan) throw new NotFoundException('Plan inexistente');
    if (code.startsWith('flex-'))
      throw new BadRequestException('Las cotizaciones no son editables.');
    const { reason, updateDebits, ...data } = dto;
    const next = { ...plan, ...data };
    if (next.monthlyPriceCents > 0 && next.yearlyPriceCents <= 0) {
      throw new BadRequestException('Falta el precio anual');
    }
    if (data.active === false) {
      const others = await this.prisma.subscriptionPlan.count({
        where: { active: true, id: { not: plan.id } },
      });
      if (!others) {
        throw new BadRequestException(
          'Tiene que quedar al menos un plan activo',
        );
      }
    }
    const changed = Object.fromEntries(
      Object.entries(data).filter(
        ([k, v]) =>
          JSON.stringify(v) !== JSON.stringify(plan[k as keyof typeof plan]),
      ),
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.subscriptionPlan.update({
        where: { id: plan.id },
        data,
      });
      await tx.auditLog.create({
        data: {
          businessId: null,
          userId: adminId,
          action: 'plan.updated',
          entity: 'plan',
          entityId: plan.id,
          metadata: { code, reason, changed },
        },
      });
      return p;
    });

    let debitsUpdated = 0;
    const priceChanged =
      updated.monthlyPriceCents !== plan.monthlyPriceCents ||
      updated.yearlyPriceCents !== plan.yearlyPriceCents ||
      updated.whatsappAddonPriceCents !== plan.whatsappAddonPriceCents;
    if (updateDebits && priceChanged && updated.monthlyPriceCents > 0) {
      const subs = await this.prisma.businessSubscription.findMany({
        where: {
          planId: plan.id,
          providerSubscriptionId: { not: null },
          status: { in: ['active', 'past_due'] },
        },
      });
      for (const sub of subs) {
        await this.billing.updateAmount(
          sub.providerSubscriptionId!,
          chargeAmount(updated, sub.billingCycle, sub.whatsappAddon),
        );
        debitsUpdated++;
      }
    }
    return { ...updated, debitsUpdated };
  }

  /**
   * Activa o quita el adicional de WhatsApp de una empresa cuyo plan no lo
   * incluye. Si tiene débito automático, se ajusta el monto.
   */
  async setWhatsappAddon(id: string, adminId: string, dto: WhatsappAddonDto) {
    const sub = await this.subscriptions.current(id);
    if (dto.enabled && !whatsappIsAddon(sub.plan)) {
      throw new BadRequestException(
        sub.plan.features.includes('whatsapp')
          ? 'El plan ya incluye WhatsApp'
          : 'El plan no ofrece el adicional de WhatsApp',
      );
    }
    if (sub.providerSubscriptionId && sub.plan.monthlyPriceCents > 0) {
      await this.billing.updateAmount(
        sub.providerSubscriptionId,
        chargeAmount(sub.plan, sub.billingCycle, dto.enabled),
      );
    }
    await this.prisma.$transaction([
      this.prisma.businessSubscription.update({
        where: { id: sub.id },
        data: { whatsappAddon: dto.enabled },
      }),
      this.audit(id, adminId, 'subscription.whatsapp_addon', sub.id, {
        enabled: dto.enabled,
        reason: dto.reason,
      }),
    ]);
    return this.business(id);
  }

  /** Equipo de Saldix con acceso al panel central. */
  team() {
    return this.prisma.user.findMany({
      where: { platformRole: 'SUPER_ADMIN' },
      select: { id: true, email: true, firstName: true, lastName: true },
      orderBy: { email: 'asc' },
    });
  }

  /** Da acceso al panel central a alguien que ya tiene cuenta en Saldix. */
  async grantAdmin(email: string, adminId: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (!user) {
      throw new NotFoundException(
        'No hay una cuenta con ese email. La persona tiene que registrarse primero.',
      );
    }
    if (user.platformRole === 'SUPER_ADMIN') {
      throw new ConflictException('Ya es parte del equipo');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { platformRole: 'SUPER_ADMIN' },
      }),
      this.audit(null, adminId, 'team.admin_granted', user.id, {
        email: user.email,
      }),
    ]);
    return this.team();
  }

  async revokeAdmin(userId: string, adminId: string) {
    if (userId === adminId) {
      throw new BadRequestException('No podés quitarte el acceso a vos mismo');
    }
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, platformRole: 'SUPER_ADMIN' },
      data: { platformRole: 'USER' },
    });
    if (!count)
      throw new NotFoundException('Esa persona no es parte del equipo');
    await this.audit(null, adminId, 'team.admin_revoked', userId, {});
    return this.team();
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
