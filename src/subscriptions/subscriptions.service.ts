import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChangePlanDto } from './dto/subscription.dto';
import { graceEndsAt, isReadOnly, periodEnd, settle } from './lifecycle';
import {
  exceededLimits,
  limitOf,
  PlanLimitsService,
} from './plan-limits.service';

/** Los planes con precio a medida (0) se contratan con ventas, no desde el panel. */
export const isSelfServe = (plan: { monthlyPriceCents: number }) =>
  plan.monthlyPriceCents > 0;

const withPlans = {
  plan: true,
  scheduledPlan: { select: { code: true, name: true } },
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
    config: ConfigService,
  ) {
    this.graceDays = Number(config.get('SUBSCRIPTION_GRACE_DAYS', 7));
  }

  listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { active: true },
      select: {
        code: true,
        name: true,
        monthlyPriceCents: true,
        yearlyPriceCents: true,
        maxStaff: true,
        maxMembers: true,
        maxBranches: true,
        maxResources: true,
        features: true,
        trialDays: true,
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

  /** Pantalla "Mi plan": plan, estado, fechas, uso de cupos e historial. */
  async summary(businessId: string) {
    const sub = await this.current(businessId);
    const [usage, events] = await Promise.all([
      this.limits.usage(businessId),
      this.prisma.billingEvent.findMany({
        where: { subscriptionId: sub.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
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
      scheduledPlan: sub.scheduledPlan,
      plan: {
        code: sub.plan.code,
        name: sub.plan.name,
        monthlyPriceCents: sub.plan.monthlyPriceCents,
        yearlyPriceCents: sub.plan.yearlyPriceCents,
        features: sub.plan.features,
      },
      usage: (Object.keys(usage) as (keyof typeof usage)[]).map((entity) => ({
        entity,
        used: usage[entity],
        limit: limitOf(sub.plan, entity),
      })),
      events,
    };
  }

  /**
   * Cambio de plan. Durante la prueba se aplica en el momento. Con un plan pago,
   * bajar de plan se programa para la renovación y subir requiere un pago
   * confirmado (cobro recurrente, Sprint 7).
   */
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
    const target = await this.prisma.subscriptionPlan.findFirst({
      where: { code: dto.planCode, active: true },
    });
    if (!target) throw new NotFoundException('Plan inexistente');
    if (!isSelfServe(target)) {
      throw new BadRequestException(
        `El plan ${target.name} se contrata con nuestro equipo comercial.`,
      );
    }
    if (target.id === sub.planId && !sub.scheduledPlanId) {
      throw new BadRequestException('Ya estás en ese plan');
    }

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

    if (sub.status === 'trialing' || target.id === sub.planId) {
      // En prueba se cambia en el momento; volver al plan actual descarta un cambio programado.
      await this.record(
        sub.id,
        actorUserId,
        'plan_changed',
        {
          from: sub.plan.code,
          to: target.code,
        },
        {
          planId: target.id,
          scheduledPlanId: null,
          ...(dto.billingCycle && { billingCycle: dto.billingCycle }),
        },
      );
    } else if (target.tier < sub.plan.tier) {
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
        'Pasar a un plan superior requiere el pago de la diferencia. Esta opción se habilita con el cobro de suscripciones.',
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
    await this.record(
      sub.id,
      actorUserId,
      'cancel_reverted',
      {},
      { cancelAtPeriodEnd: false },
    );
    return this.summary(businessId);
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
