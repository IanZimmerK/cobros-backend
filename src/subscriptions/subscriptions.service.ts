import {
  type SelectionDto,
  quoteModules,
  resolveModules,
  modular,
  lowerPlan,
} from './modules';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chargeAmount, hasWhatsApp } from '../billing/pricing';
import { whatsappQuota } from '../notifications/whatsapp-quota';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import {
  BILLING_PROVIDER,
  type BillingProvider,
} from '../billing/providers/billing-provider';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePlanDto } from './dto/subscription.dto';
import { graceEndsAt, isReadOnly, periodEnd, settle } from './lifecycle';
import {
  exceededLimits,
  limitOf,
  PlanLimitsService,
} from './plan-limits.service';
import { whatsappMode } from '../notifications/whatsapp-mode';

/** Los planes con precio a medida (0) se contratan con ventas, no desde el panel. */
export const isSelfServe = (plan: {
  monthlyPriceCents: number;
  isCustom: boolean;
  active: boolean;
}) => plan.active && !plan.isCustom && plan.monthlyPriceCents > 0;

const withPlans = {
  plan: true,
  scheduledPlan: {
    select: {
      code: true,
      name: true,
      highlights: true,
      features: true,
      monthlyPriceCents: true,
      yearlyPriceCents: true,
      whatsappAddonPriceCents: true,
    },
  },
} satisfies Prisma.BusinessSubscriptionInclude;

export type CurrentSubscription = Prisma.BusinessSubscriptionGetPayload<{
  include: typeof withPlans;
}>;

/** 402: la acción requiere una suscripción vigente o un pago. */
export class PaymentRequiredException extends HttpException {
  constructor(message: string) {
    super(
      { statusCode: 402, error: 'Payment Required', message },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);
  private readonly graceDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: PlanLimitsService,
    private readonly config: ConfigService,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
  ) {
    this.graceDays = Number(config.get('SUBSCRIPTION_GRACE_DAYS', 7));
  }

  async quote(selection: SelectionDto) {
    const quote = await quoteModules(this.prisma, this.config, selection);
    // El panel explica quién paga a Meta: Saldix (plataforma) o el comercio.
    return { ...quote, whatsappMode: whatsappMode(this.config) };
  }
  async resolvePlan(
    code: string,
    selection?: SelectionDto,
    currentCode?: string,
  ) {
    if (selection)
      return resolveModules(this.prisma, this.config, selection, code);
    if (modular(code) && currentCode !== code)
      throw new BadRequestException('Revisá la selección de módulos.');
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { code, active: true },
    });
    if (!plan) throw new NotFoundException('Plan inexistente');
    if (!isSelfServe(plan) && !(modular(code) && currentCode === code))
      throw new BadRequestException(
        'Este plan se contrata con el equipo comercial.',
      );
    return plan;
  }
  listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { active: true, isCustom: false },
      select: {
        tier: true,
        code: true,
        name: true,
        monthlyPriceCents: true,
        yearlyPriceCents: true,
        maxMembers: true,
        features: true,
        trialDays: true,
        description: true,
        highlights: true,
        featured: true,
        whatsappAddonPriceCents: true,
      },
      orderBy: { tier: 'asc' },
    });
  }

  /**
   * Suscripción con su estado al día: aplica (y registra) las transiciones
   * vencidas antes de devolverla. Se usa en cada acceso a un tenant.
   */
  async current(
    businessId: string,
    now = new Date(),
  ): Promise<CurrentSubscription> {
    const sub = await this.prisma.businessSubscription.findUnique({
      where: { businessId },
      include: withPlans,
    });
    if (!sub) throw new NotFoundException('La empresa no tiene suscripción');

    const transitions = settle(sub, now, this.graceDays);
    if (!transitions.length) return sub;

    const final = transitions.at(-1)!.status;
    let from: SubscriptionStatus = sub.status;
    const updated = await this.prisma.$transaction(async (tx) => {
      // Condición sobre el estado leído: si otro pedido ya lo actualizó, no se duplica.
      const { count } = await tx.businessSubscription.updateMany({
        where: { id: sub.id, status: sub.status },
        data: {
          status: final,
          ...(final === 'suspended' && { suspendedAt: now }),
          ...(final === 'canceled' && { canceledAt: now }),
        },
      });
      if (count) {
        await tx.billingEvent.createMany({
          data: transitions.map((t) => {
            const event = {
              subscriptionId: sub.id,
              type: 'status_changed',
              fromStatus: from,
              toStatus: t.status,
              metadata: { reason: t.reason },
            };
            from = t.status;
            return event;
          }),
        });
      }
      return tx.businessSubscription.findUniqueOrThrow({
        where: { id: sub.id },
        include: withPlans,
      });
    });
    this.logger.log(`Suscripción ${sub.id}: ${sub.status} → ${updated.status}`);
    if (updated.status === 'canceled' && updated.providerSubscriptionId) {
      // Fin de la suscripción: se da de baja el débito automático.
      await this.provider
        .setStatus(updated.providerSubscriptionId, 'cancelled')
        .catch((e: Error) =>
          this.logger.warn(`No se pudo cancelar el débito: ${e.message}`),
        );
      return this.prisma.businessSubscription.update({
        where: { id: sub.id },
        data: { providerSubscriptionId: null },
        include: withPlans,
      });
    }
    return updated;
  }

  /** Revisa periódicamente las suscripciones con vencimientos, aunque nadie entre al panel. */
  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    const due = await this.prisma.businessSubscription.findMany({
      where: { status: { in: ['trialing', 'active', 'past_due'] } },
      select: { businessId: true },
    });
    for (const { businessId } of due) {
      await this.current(businessId).catch((e: Error) =>
        this.logger.error(`No se pudo actualizar ${businessId}: ${e.message}`),
      );
    }
  }

  /** Pantalla "Mi plan": plan, estado, fechas, uso, medio de pago, comprobantes e historial. */
  async summary(businessId: string) {
    const sub = await this.current(businessId);
    const [usage, events, invoices, pendingCheckout, whatsappUsage] =
      await Promise.all([
        this.limits.usage(businessId),
        this.prisma.billingEvent.findMany({
          where: { subscriptionId: sub.id },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        this.prisma.subscriptionInvoice.findMany({
          where: { subscriptionId: sub.id },
          select: {
            id: true,
            status: true,
            amountCents: true,
            currency: true,
            periodStart: true,
            periodEnd: true,
            paidAt: true,
            failureReason: true,
            createdAt: true,
            plan: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 24,
        }),
        this.prisma.subscriptionCheckout.findFirst({
          where: {
            subscriptionId: sub.id,
            status: 'PENDING',
            createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          },
          select: { id: true, checkoutUrl: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        }),
        whatsappQuota(this.prisma, businessId),
      ]);
    return {
      status: sub.status,
      readOnly: isReadOnly(sub.status),
      billingCycle: sub.billingCycle,
      trialEndsAt: sub.trialEndsAt,
      currentPeriodEnd: sub.currentPeriodEnd,
      periodEndsAt: periodEnd(sub),
      graceEndsAt:
        sub.status === 'past_due' ? graceEndsAt(sub, this.graceDays) : null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      scheduledPlan: sub.scheduledPlan
        ? {
            code: sub.scheduledPlan.code,
            name: sub.scheduledPlan.name,
            amountCents: chargeAmount(
              sub.scheduledPlan,
              sub.billingCycle,
              sub.whatsappAddon,
            ),
            highlights: sub.scheduledPlan.highlights,
          }
        : null,
      whatsappAddon: sub.whatsappAddon,
      whatsapp: hasWhatsApp(sub.plan, sub.whatsappAddon),
      /** Mensajes de WhatsApp de este mes y tope del plan (null = sin tope). */
      whatsappUsage,
      amountCents: chargeAmount(sub.plan, sub.billingCycle, sub.whatsappAddon),
      paymentMethod: sub.providerSubscriptionId
        ? { provider: sub.billingProvider }
        : null,
      pendingCheckout,
      invoices,
      plan: {
        maxMembers: sub.plan.maxMembers,
        highlights: sub.plan.highlights,
        tier: sub.plan.tier,
        code: sub.plan.code,
        name: sub.plan.name,
        monthlyPriceCents: sub.plan.monthlyPriceCents,
        yearlyPriceCents: sub.plan.yearlyPriceCents,
        features: sub.plan.features,
        whatsappAddonPriceCents: sub.plan.whatsappAddonPriceCents,
        isCustom: sub.plan.isCustom,
      },
      usage: (Object.keys(usage) as (keyof typeof usage)[]).map((entity) => ({
        entity,
        used: usage[entity],
        limit: limitOf(sub.plan, entity),
      })),
      events,
    };
  }

  /** Solo permite programar una baja o deshacer una elección pendiente. */
  async changePlan(
    businessId: string,
    actorUserId: string,
    dto: ChangePlanDto,
  ) {
    const sub = await this.current(businessId);
    if (isReadOnly(sub.status) || sub.status === 'past_due') {
      throw new PaymentRequiredException(
        'Regularizá el pago de tu suscripción para cambiar de plan.',
      );
    }
    const target = await this.resolvePlan(
      dto.planCode,
      dto.selection,
      sub.plan.code,
    );
    if (target.id === sub.planId && !sub.scheduledPlanId) {
      throw new BadRequestException('Ya estás en ese plan');
    }

    if (sub.cancelAtPeriodEnd)
      throw new ConflictException('Primero elegí Mantener mi suscripción.');
    if (dto.billingCycle && dto.billingCycle !== sub.billingCycle)
      throw new BadRequestException(
        'El cambio de ciclo requiere un nuevo checkout.',
      );
    if (sub.scheduledPlanId && target.id !== sub.planId)
      throw new ConflictException(
        'Ya hay un cambio programado. Primero confirmá que querés conservar tu plan actual.',
      );
    if (sub.status === 'trialing' && target.id !== sub.planId)
      throw new PaymentRequiredException(
        'Elegí el plan y autorizá el pago. Conservás la prueba actual hasta que se acredite el primer cobro.',
      );
    const exceeded = exceededLimits(
      await this.limits.usage(businessId),
      target,
    );
    if (exceeded.length) {
      throw new ConflictException({
        statusCode: 409,
        message: `Para pasar a ${target.name} primero reducí: ${exceeded
          .map((e) => `${e.label} (${e.used} de ${e.limit})`)
          .join(', ')}.`,
        exceeded,
      });
    }

    if (target.id === sub.planId) {
      await this.syncDebitAmount(sub, target, sub.billingCycle);
      await this.record(
        sub.id,
        actorUserId,
        'plan_schedule_reverted',
        { from: sub.scheduledPlan?.code ?? null, to: target.code },
        { scheduledPlanId: null },
      );
    } else if (lowerPlan(sub.plan, target, sub.billingCycle === 'YEARLY')) {
      await this.syncDebitAmount(sub, target, sub.billingCycle);
      await this.record(
        sub.id,
        actorUserId,
        'plan_scheduled',
        {
          from: sub.plan.code,
          to: target.code,
          effectiveAt: sub.currentPeriodEnd,
        },
        { scheduledPlanId: target.id },
      );
    } else {
      throw new PaymentRequiredException(
        'Para subir de plan iniciá el pago del nuevo plan: el cambio se aplica cuando se confirma.',
      );
    }
    return this.summary(businessId);
  }

  async cancel(businessId: string, actorUserId: string) {
    const sub = await this.current(businessId);
    if (isReadOnly(sub.status))
      throw new BadRequestException('La suscripción ya no está vigente');
    if (sub.cancelAtPeriodEnd)
      throw new BadRequestException('La cancelación ya está programada');
    // Se pausa el débito: si el dueño se arrepiente, se reanuda sin volver a cargar la tarjeta.
    if (sub.providerSubscriptionId) {
      await this.provider.setStatus(sub.providerSubscriptionId, 'paused');
    }
    await this.record(
      sub.id,
      actorUserId,
      'cancel_requested',
      {
        effectiveAt: periodEnd(sub),
      },
      { cancelAtPeriodEnd: true },
    );
    return this.summary(businessId);
  }

  async resume(businessId: string, actorUserId: string) {
    const sub = await this.current(businessId);
    if (!sub.cancelAtPeriodEnd || isReadOnly(sub.status)) {
      throw new BadRequestException(
        'No hay una cancelación pendiente para revertir',
      );
    }
    if (sub.providerSubscriptionId) {
      await this.provider.setStatus(sub.providerSubscriptionId, 'authorized');
    }
    await this.record(
      sub.id,
      actorUserId,
      'cancel_reverted',
      {},
      { cancelAtPeriodEnd: false },
    );
    return this.summary(businessId);
  }

  /** Ajusta el monto del débito vigente al precio del plan (si hay débito). */
  private async syncDebitAmount(
    sub: CurrentSubscription,
    plan: Parameters<typeof chargeAmount>[0],
    cycle: CurrentSubscription['billingCycle'],
  ) {
    if (!sub.providerSubscriptionId) return;
    await this.provider.updateAmount(
      sub.providerSubscriptionId,
      chargeAmount(plan, cycle, sub.whatsappAddon),
    );
  }

  private record(
    subscriptionId: string,
    actorUserId: string,
    type: string,
    metadata: Prisma.InputJsonObject,
    data: Prisma.BusinessSubscriptionUncheckedUpdateInput,
  ) {
    return this.prisma.$transaction([
      this.prisma.businessSubscription.update({
        where: { id: subscriptionId },
        data,
      }),
      this.prisma.billingEvent.create({
        data: { subscriptionId, type, metadata, actorUserId },
      }),
    ]);
  }
}
