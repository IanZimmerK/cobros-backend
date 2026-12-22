import { lowerPlan } from '../subscriptions/modules';
import { frontendUrl } from '../config/frontend-url';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chargeAmount } from './pricing';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InvoiceStatus, Prisma, WebhookEvent } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  exceededLimits,
  PlanLimitsService,
} from '../subscriptions/plan-limits.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CreateCheckoutDto } from './dto/checkout.dto';
import { addCycle, periodStartFor } from './periods';
import {
  BILLING_PROVIDER,
  type BillingProvider,
  ProviderPaymentStatus,
  WebhookRequest,
} from './providers/billing-provider';

const MAX_WEBHOOK_ATTEMPTS = 5;
/** Un checkout con el primer cobro a más de esto se considera "diferido" (prueba o cambio de tarjeta). */
const DEFERRED_MS = 60_000;

const INVOICE_STATUS: Partial<Record<ProviderPaymentStatus, InvoiceStatus>> = {
  approved: 'PAID',
  rejected: 'FAILED',
  refunded: 'REFUNDED',
};

/** Transiciones válidas de un comprobante (un webhook tardío no puede "desaprobar" un cobro). */
const INVOICE_TRANSITIONS: Record<InvoiceStatus, InvoiceStatus[]> = {
  FAILED: ['PAID'],
  PAID: ['REFUNDED'],
  REFUNDED: [],
};

export type WebhookResult = 'processed' | 'duplicate' | 'ignored';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly limits: PlanLimitsService,
    private readonly config: ConfigService,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
  ) {}

  // ——— Checkout ———

  /**
   * Crea un débito automático en el proveedor y devuelve la URL donde el dueño
   * autoriza el pago. El plan y el estado cambian recién cuando el proveedor
   * confirma (webhook), nunca por la vuelta del navegador.
   */
  async createCheckout(
    businessId: string,
    actor: { sub: string; email: string },
    dto: CreateCheckoutDto,
  ) {
    const sub = await this.subscriptions.current(businessId);
    if (['trialing', 'active'].includes(sub.status)) {
      if (sub.cancelAtPeriodEnd)
        throw new ConflictException('Primero elegí Mantener mi suscripción.');
      if (sub.scheduledPlanId)
        throw new ConflictException(
          'Deshacé el cambio programado antes de iniciar otro pago.',
        );
    }
    const plan = await this.subscriptions.resolvePlan(
      dto.planCode,
      dto.selection,
      sub.plan.code,
    );
    const exceeded = exceededLimits(await this.limits.usage(businessId), plan);
    if (exceeded.length) {
      throw new ConflictException(
        `Para pasar a ${plan.name} primero reducí: ${exceeded.map((e) => `${e.label} (${e.used} de ${e.limit})`).join(', ')}.`,
      );
    }

    const cycle = dto.billingCycle ?? sub.billingCycle;
    const now = new Date();
    let startsAt = now;
    if (sub.status === 'trialing' && sub.trialEndsAt && sub.trialEndsAt > now) {
      startsAt = sub.trialEndsAt; // se cobra al terminar la prueba
    } else if (sub.status === 'active') {
      if (
        plan.id !== sub.planId &&
        lowerPlan(sub.plan, plan, cycle === 'YEARLY')
      ) {
        throw new BadRequestException(
          'Para bajar de plan usá "Cambiar plan": se aplica al renovar.',
        );
      }
      const sameTerms = plan.id === sub.planId && cycle === sub.billingCycle;
      // Cambio de medio de pago: el nuevo débito empieza cuando vence lo ya pago.
      if (sameTerms && sub.currentPeriodEnd) startsAt = sub.currentPeriodEnd;
    }

    const amountCents = chargeAmount(plan, cycle, sub.whatsappAddon);
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { name: true, currency: true },
    });

    // Un solo checkout pendiente por vez.
    const stale = await this.prisma.subscriptionCheckout.findMany({
      where: { subscriptionId: sub.id, status: 'PENDING' },
    });
    for (const c of stale) {
      await this.prisma.subscriptionCheckout.update({
        where: { id: c.id },
        data: { status: 'EXPIRED' },
      });
      if (c.providerSubscriptionId)
        await this.cancelAtProvider(c.providerSubscriptionId);
    }

    const checkout = await this.prisma.subscriptionCheckout.create({
      data: {
        subscriptionId: sub.id,
        planId: plan.id,
        billingCycle: cycle,
        amountCents,
        currency: business.currency,
        provider: this.provider.name,
        startsAt,
        createdById: actor.sub,
      },
    });
    const frontend = frontendUrl(this.config);
    const created = await this.provider.createCheckout({
      checkoutId: checkout.id,
      reason: `Saldix ${plan.name} · ${business.name}`,
      payerEmail: actor.email,
      amountCents,
      currency: business.currency,
      cycle,
      startsAt,
      backUrl: `${frontend}/panel/${businessId}/plan?checkout=${checkout.id}`,
    });
    await this.prisma.subscriptionCheckout.update({
      where: { id: checkout.id },
      data: {
        providerSubscriptionId: created.providerSubscriptionId,
        checkoutUrl: created.checkoutUrl,
      },
    });
    return {
      checkoutId: checkout.id,
      checkoutUrl: created.checkoutUrl,
      firstChargeAt: startsAt,
    };
  }

  // ——— Webhooks ———

  async ingestWebhook(
    providerName: string,
    req: WebhookRequest,
  ): Promise<WebhookResult> {
    if (providerName !== this.provider.name) throw new NotFoundException();
    const parsed = this.provider.parseWebhook(req); // lanza si la firma es inválida
    if (!parsed) return 'ignored';

    let event: WebhookEvent;
    try {
      event = await this.prisma.webhookEvent.create({
        data: {
          provider: this.provider.name,
          eventKey: parsed.eventKey,
          topic: parsed.topic,
          resourceId: parsed.resourceId,
          payload: req.body ?? {},
        },
      });
    } catch (e) {
      if (
        !(e instanceof Prisma.PrismaClientKnownRequestError) ||
        e.code !== 'P2002'
      )
        throw e;
      const existing = await this.prisma.webhookEvent.findUniqueOrThrow({
        where: {
          provider_eventKey: {
            provider: this.provider.name,
            eventKey: parsed.eventKey,
          },
        },
      });
      if (existing.status === 'PROCESSED' || existing.status === 'IGNORED')
        return 'duplicate';
      event = existing; // quedó fallido o a medias: se reintenta
    }
    return this.process(event);
  }

  /** Reintenta las notificaciones que fallaron (además de los reintentos del proveedor). */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailedWebhooks() {
    const failed = await this.prisma.webhookEvent.findMany({
      where: { status: 'FAILED', attempts: { lt: MAX_WEBHOOK_ATTEMPTS } },
      orderBy: { receivedAt: 'asc' },
      take: 50,
    });
    for (const event of failed)
      await this.process(event).catch(() => undefined);
  }

  private async process(event: WebhookEvent): Promise<WebhookResult> {
    try {
      const handled =
        event.topic === 'payment'
          ? await this.reconcilePayment(event.resourceId)
          : await this.reconcileSubscription(event.resourceId);
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: handled ? 'PROCESSED' : 'IGNORED',
          attempts: { increment: 1 },
          processedAt: new Date(),
          lastError: null,
        },
      });
      return handled ? 'processed' : 'ignored';
    } catch (e) {
      this.logger.error(
        `Webhook ${event.id} (${event.topic} ${event.resourceId}) falló: ${(e as Error).message}`,
      );
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'FAILED',
          attempts: { increment: 1 },
          lastError: (e as Error).message.slice(0, 500),
        },
      });
      throw e;
    }
  }

  // ——— Conciliación ———

  /** Cambios del débito automático (autorizado, pausado, cancelado por el pagador). */
  async reconcileSubscription(
    providerSubscriptionId: string,
  ): Promise<boolean> {
    const remote = await this.provider.getSubscription(providerSubscriptionId);
    const checkout = await this.prisma.subscriptionCheckout.findUnique({
      where: { providerSubscriptionId },
      include: { plan: true },
    });
    if (!checkout) return false;

    let replacedMandate: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSubscription(tx, checkout.subscriptionId);
      const isMandate = sub.providerSubscriptionId === providerSubscriptionId;

      if (remote.status === 'authorized' && checkout.status === 'PENDING') {
        const claimed = await tx.subscriptionCheckout.updateMany({
          where: { id: checkout.id, status: 'PENDING' },
          data: { status: 'AUTHORIZED' },
        });
        if (!claimed.count) return;

        await tx.billingEvent.create({
          data: {
            subscriptionId: sub.id,
            type: 'payment_method_authorized',
            metadata: {
              plan: checkout.plan.code,
              firstChargeAt: checkout.startsAt.toISOString(),
            },
          },
        });
        // Cobro diferido (prueba o cambio de tarjeta): el débito pasa a ser el vigente ya.
        // Si el cobro es inmediato, se adopta cuando el pago se aprueba.
        if (
          checkout.startsAt.getTime() - Date.now() > DEFERRED_MS &&
          !isMandate
        ) {
          replacedMandate = sub.providerSubscriptionId;
          await tx.businessSubscription.update({
            where: { id: sub.id },
            data: {
              providerSubscriptionId,
              billingProvider: checkout.provider,
              cancelAtPeriodEnd: false,
              ...(sub.status === 'trialing' && {
                scheduledPlanId:
                  checkout.planId === sub.planId ? null : checkout.planId,
                billingCycle: checkout.billingCycle,
              }),
            },
          });
          if (sub.status === 'trialing' && sub.planId !== checkout.planId) {
            await tx.billingEvent.create({
              data: {
                subscriptionId: sub.id,
                type: 'plan_scheduled',
                metadata: { from: sub.plan.code, to: checkout.plan.code },
              },
            });
          }
        }
      } else if (remote.status === 'cancelled') {
        if (checkout.status === 'PENDING' || checkout.status === 'AUTHORIZED') {
          await tx.subscriptionCheckout.update({
            where: { id: checkout.id },
            data: { status: 'CANCELED' },
          });
        }
        // El dueño dio de baja el débito desde Mercado Pago: sigue hasta fin del período.
        if (isMandate && !sub.cancelAtPeriodEnd && sub.status !== 'canceled') {
          await tx.businessSubscription.update({
            where: { id: sub.id },
            data: { cancelAtPeriodEnd: true, providerSubscriptionId: null },
          });
          await tx.billingEvent.create({
            data: {
              subscriptionId: sub.id,
              type: 'mandate_cancelled',
              metadata: { by: 'provider' },
            },
          });
        }
      }
    });
    if (replacedMandate) await this.cancelAtProvider(replacedMandate);
    return true;
  }

  /** Un cobro (aprobado, rechazado o devuelto) de un débito automático. */
  async reconcilePayment(paymentId: string): Promise<boolean> {
    const payment = await this.provider.getPayment(paymentId);
    const status = INVOICE_STATUS[payment.status];
    if (!status) return false; // pendiente: llegará otra notificación
    const checkout = await this.prisma.subscriptionCheckout.findUnique({
      where: { providerSubscriptionId: payment.subscriptionId },
      include: { plan: true },
    });
    if (!checkout) return false;

    let replacedMandate: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.lockSubscription(tx, checkout.subscriptionId);
      const existing = await tx.subscriptionInvoice.findUnique({
        where: { providerPaymentId: payment.id },
      });
      if (
        existing &&
        (existing.status === status ||
          !INVOICE_TRANSITIONS[existing.status].includes(status))
      ) {
        return; // duplicado o tardío
      }

      if (status === 'PAID') {
        const live = await tx.subscriptionCheckout.findUniqueOrThrow({
          where: { id: checkout.id },
        });
        if (
          ['EXPIRED', 'CANCELED'].includes(live.status) &&
          sub.providerSubscriptionId !== payment.subscriptionId
        )
          throw new ConflictException(
            'Pago de una autorización reemplazada. Requiere conciliación.',
          );
        if (payment.currency !== checkout.currency)
          throw new ConflictException(
            'La moneda no coincide con la autorización.',
          );

        const isNewMandate =
          sub.providerSubscriptionId !== payment.subscriptionId;
        const planId = isNewMandate
          ? checkout.planId
          : (sub.scheduledPlanId ?? sub.planId);
        if (planId !== sub.planId) {
          const expected = isNewMandate
            ? checkout.amountCents
            : chargeAmount(
                await tx.subscriptionPlan.findUniqueOrThrow({
                  where: { id: planId },
                }),
                checkout.billingCycle,
                sub.whatsappAddon,
              );
          if (payment.amountCents !== expected)
            throw new ConflictException(
              'El importe cobrado no corresponde al cambio de plan.',
            );
        }
        const start = periodStartFor({
          renewal:
            !isNewMandate &&
            (sub.status === 'active' || sub.status === 'past_due'),
          previousEnd: sub.currentPeriodEnd,
          paidAt: payment.date,
          cycle: checkout.billingCycle,
        });
        const end = addCycle(start, checkout.billingCycle);
        if (isNewMandate) replacedMandate = sub.providerSubscriptionId;

        await tx.businessSubscription.update({
          where: { id: sub.id },
          data: {
            status: 'active',
            planId,
            billingCycle: checkout.billingCycle,
            currentPeriodStart: start,
            currentPeriodEnd: end,
            scheduledPlanId: null,
            suspendedAt: null,
            canceledAt: null,
            ...(isNewMandate && {
              providerSubscriptionId: payment.subscriptionId,
              billingProvider: checkout.provider,
              cancelAtPeriodEnd: false,
            }),
          },
        });
        await tx.subscriptionCheckout.update({
          where: { id: checkout.id },
          data: { status: 'AUTHORIZED' },
        });
        await this.saveInvoice(tx, existing?.id, {
          subscriptionId: sub.id,
          planId,
          provider: checkout.provider,
          providerPaymentId: payment.id,
          amountCents: payment.amountCents,
          currency: payment.currency,
          status,
          failureReason: null,
          periodStart: start,
          periodEnd: end,
          paidAt: payment.date,
        });
        await tx.billingEvent.create({
          data: {
            subscriptionId: sub.id,
            type: 'payment_succeeded',
            fromStatus: sub.status,
            toStatus: 'active',
            metadata: {
              amountCents: payment.amountCents,
              periodEnd: end.toISOString(),
            },
          },
        });
        if (planId !== sub.planId) {
          const newPlan = await tx.subscriptionPlan.findUniqueOrThrow({
            where: { id: planId },
          });
          await tx.billingEvent.create({
            data: {
              subscriptionId: sub.id,
              type: 'plan_changed',
              metadata: { from: sub.plan.code, to: newPlan.code },
            },
          });
        }
      } else {
        // Falló el primer cobro de un débito nuevo (subida de plan o regularización):
        // se da de baja para que no cobre por su cuenta más adelante.
        if (
          status === 'FAILED' &&
          sub.providerSubscriptionId !== payment.subscriptionId
        ) {
          replacedMandate = payment.subscriptionId;
          await tx.subscriptionCheckout.update({
            where: { id: checkout.id },
            data: { status: 'CANCELED' },
          });
        }
        await this.saveInvoice(tx, existing?.id, {
          subscriptionId: sub.id,
          planId: existing?.planId ?? checkout.planId,
          provider: checkout.provider,
          providerPaymentId: payment.id,
          amountCents: payment.amountCents,
          currency: payment.currency,
          status,
          failureReason: payment.failureReason,
          periodStart: existing?.periodStart ?? null,
          periodEnd: existing?.periodEnd ?? null,
          paidAt: existing?.paidAt ?? null,
        });
        await tx.billingEvent.create({
          data: {
            subscriptionId: sub.id,
            type: status === 'FAILED' ? 'payment_failed' : 'payment_refunded',
            metadata: {
              amountCents: payment.amountCents,
              reason: payment.failureReason,
            },
          },
        });
      }
    });
    // Débito reemplazado o fallido: se cancela en el proveedor fuera de la transacción.
    if (replacedMandate) await this.cancelAtProvider(replacedMandate);
    return true;
  }

  private saveInvoice(
    tx: Prisma.TransactionClient,
    existingId: string | undefined,
    data: Prisma.SubscriptionInvoiceUncheckedCreateInput,
  ) {
    return existingId
      ? tx.subscriptionInvoice.update({ where: { id: existingId }, data })
      : tx.subscriptionInvoice.create({ data });
  }

  /** Bloquea la fila de la suscripción: dos webhooks del mismo negocio se procesan de a uno. */
  private async lockSubscription(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "BusinessSubscription" WHERE id = ${id} FOR UPDATE`;
    return tx.businessSubscription.findUniqueOrThrow({
      where: { id },
      include: { plan: true },
    });
  }

  private async cancelAtProvider(providerSubscriptionId: string) {
    try {
      await this.provider.setStatus(providerSubscriptionId, 'cancelled');
    } catch (e) {
      this.logger.warn(
        `No se pudo cancelar ${providerSubscriptionId} en el proveedor: ${(e as Error).message}`,
      );
    }
  }
}
