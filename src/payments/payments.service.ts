import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, WebhookEvent } from '@prisma/client';
import type { WebhookRequest } from '../billing/providers/billing-provider';
import { isOverlapViolation } from '../bookings/booking-conflict';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CashService } from '../cash/cash.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConnectionsService } from './connections.service';
import {
  nextPaymentStatus,
  paymentRequirement,
  PaymentRequirement,
} from './payment-rules';
import {
  MERCHANT_PROVIDER,
  MerchantAuthError,
  MerchantPaymentNotFoundError,
  type MerchantProvider,
} from './providers/merchant-provider';

const MAX_WEBHOOK_ATTEMPTS = 5;

export type PaymentWebhookResult = 'processed' | 'duplicate' | 'ignored';

/** Cobro de reservas en la cuenta de Mercado Pago de cada negocio. */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly connections: ConnectionsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly cash: CashService,
    private readonly notifications: NotificationsService,
    @Inject(MERCHANT_PROVIDER) private readonly provider: MerchantProvider,
  ) {}

  private get webhookProvider() {
    return `${this.provider.name}-merchant`;
  }

  /**
   * Devuelve una función que dice qué cobra el negocio por reservar cada
   * servicio (null = no se cobra online). Consulta modo, conexión y plan una vez.
   */
  async requirementResolver(businessId: string) {
    const [business, sub, connected] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { onlinePaymentMode: true, paymentHoldMinutes: true },
      }),
      this.subscriptions.current(businessId),
      this.connections.isConnected(businessId),
    ]);
    const planAllows = sub.plan.features.includes('online_payments');
    return {
      holdMinutes: business.paymentHoldMinutes,
      requirementFor: (service: {
        priceCents: number;
        depositCents: number;
      }): PaymentRequirement | null =>
        paymentRequirement({
          mode: business.onlinePaymentMode,
          connected,
          planAllows,
          service,
        }),
    };
  }

  /**
   * Crea el cobro de una reserva pendiente y devuelve la URL de pago. Si el
   * proveedor falla, la reserva se cancela para no dejar el turno bloqueado.
   */
  async startCheckout(bookingId: string, requirement: PaymentRequirement) {
    const booking = await this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        service: { select: { name: true } },
        customer: { select: { firstName: true, lastName: true, email: true } },
        business: {
          select: { name: true, currency: true, paymentHoldMinutes: true },
        },
      },
    });
    const expiresAt = new Date(
      Date.now() + booking.business.paymentHoldMinutes * 60_000,
    );
    const payment = await this.prisma.payment.create({
      data: {
        businessId: booking.businessId,
        bookingId,
        customerId: booking.customerId,
        provider: this.provider.name,
        kind: requirement.kind,
        amountCents: requirement.amountCents,
        currency: booking.business.currency,
        expiresAt,
      },
    });

    try {
      const token = await this.connections.accessToken(booking.businessId);
      const api = this.config.get<string>(
        'API_PUBLIC_URL',
        'http://localhost:4000/api',
      );
      const frontend = this.config.get<string>(
        'FRONTEND_URL',
        'http://localhost:3000',
      );
      const pref = await this.provider.createPreference(token, {
        paymentId: payment.id,
        title: `${requirement.kind === 'DEPOSIT' ? 'Seña' : 'Pago'} · ${booking.service.name} · ${booking.business.name}`,
        amountCents: requirement.amountCents,
        currency: booking.business.currency,
        payer: {
          email: booking.customer.email,
          name: `${booking.customer.firstName} ${booking.customer.lastName}`,
        },
        expiresAt,
        notificationUrl: `${api}/webhooks/payments/${this.provider.name}?business=${booking.businessId}`,
        backUrl: `${frontend}/reserva/${booking.manageToken}`,
      });
      return this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          providerPreferenceId: pref.preferenceId,
          checkoutUrl: pref.checkoutUrl,
        },
      });
    } catch (e) {
      if (e instanceof MerchantAuthError)
        await this.connections.markAuthError(booking.businessId, e.message);
      this.logger.error(
        `No se pudo crear el cobro de la reserva ${bookingId}: ${(e as Error).message}`,
      );
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'CANCELED', statusDetail: 'checkout_failed' },
        }),
        this.prisma.booking.update({
          where: { id: bookingId },
          data: { status: 'CANCELED' },
        }),
      ]);
      throw new BadGatewayException(
        'No pudimos iniciar el pago. Probá de nuevo en unos minutos.',
      );
    }
  }

  /** Cobro online de un pedido del catálogo (el pedido queda esperando el pago). */
  async startOrderCheckout(orderId: string) {
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        customer: { select: { firstName: true, lastName: true, email: true } },
      },
    });
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: order.businessId },
      select: { name: true, currency: true, paymentHoldMinutes: true },
    });
    const expiresAt = new Date(
      Date.now() + Math.max(business.paymentHoldMinutes, 30) * 60_000,
    );
    const payment = await this.prisma.payment.create({
      data: {
        businessId: order.businessId,
        orderId,
        customerId: order.customerId,
        provider: this.provider.name,
        kind: 'FULL',
        amountCents: order.totalCents,
        currency: business.currency,
        expiresAt,
      },
    });
    try {
      const token = await this.connections.accessToken(order.businessId);
      const api = this.config.get<string>(
        'API_PUBLIC_URL',
        'http://localhost:4000/api',
      );
      const frontend = this.config.get<string>(
        'FRONTEND_URL',
        'http://localhost:3000',
      );
      const pref = await this.provider.createPreference(token, {
        paymentId: payment.id,
        title: `Pedido #${order.number} · ${business.name}`,
        amountCents: order.totalCents,
        currency: business.currency,
        payer: {
          email: order.customer.email,
          name: `${order.customer.firstName} ${order.customer.lastName}`,
        },
        expiresAt,
        notificationUrl: `${api}/webhooks/payments/${this.provider.name}?business=${order.businessId}`,
        backUrl: `${frontend}/pedido/${order.publicToken}`,
      });
      return this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          providerPreferenceId: pref.preferenceId,
          checkoutUrl: pref.checkoutUrl,
        },
      });
    } catch (e) {
      if (e instanceof MerchantAuthError)
        await this.connections.markAuthError(order.businessId, e.message);
      this.logger.error(
        `No se pudo crear el cobro del pedido ${orderId}: ${(e as Error).message}`,
      );
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'CANCELED', statusDetail: 'checkout_failed' },
        }),
        this.prisma.order.update({
          where: { id: orderId },
          data: { status: 'CANCELED' },
        }),
      ]);
      throw new BadGatewayException(
        'No pudimos iniciar el pago. Probá de nuevo en unos minutos.',
      );
    }
  }

  // ——— Webhooks ———

  async ingestWebhook(
    providerName: string,
    businessId: string | undefined,
    req: WebhookRequest,
  ): Promise<PaymentWebhookResult> {
    if (providerName !== this.provider.name) throw new NotFoundException();
    const parsed = this.provider.parseWebhook(req); // lanza si la firma es inválida
    if (!parsed) return 'ignored';
    if (!businessId) throw new BadRequestException('Falta el negocio');

    let event: WebhookEvent;
    try {
      event = await this.prisma.webhookEvent.create({
        data: {
          provider: this.webhookProvider,
          eventKey: `${businessId}:${parsed.eventKey}`,
          topic: 'payment',
          resourceId: `${businessId}:${parsed.paymentId}`,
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
            provider: this.webhookProvider,
            eventKey: `${businessId}:${parsed.eventKey}`,
          },
        },
      });
      if (existing.status === 'PROCESSED' || existing.status === 'IGNORED')
        return 'duplicate';
      event = existing;
    }
    return this.process(event);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailedWebhooks() {
    const failed = await this.prisma.webhookEvent.findMany({
      where: {
        provider: this.webhookProvider,
        status: 'FAILED',
        attempts: { lt: MAX_WEBHOOK_ATTEMPTS },
      },
      orderBy: { receivedAt: 'asc' },
      take: 50,
    });
    for (const event of failed)
      await this.process(event).catch(() => undefined);
  }

  private async process(event: WebhookEvent): Promise<PaymentWebhookResult> {
    const [businessId, paymentId] = event.resourceId.split(':');
    try {
      const handled = await this.reconcile(businessId, paymentId);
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
        `Webhook de pago ${event.id} falló: ${(e as Error).message}`,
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

  /**
   * Concilia un pago consultándolo en el proveedor con el token de ESE negocio:
   * así solo se acepta un pago que efectivamente cobró ese comercio y que
   * corresponde a un cobro nuestro del mismo negocio.
   */
  async reconcile(
    businessId: string,
    providerPaymentId: string,
  ): Promise<boolean> {
    let remote;
    try {
      remote = await this.provider.getPayment(
        await this.connections.accessToken(businessId),
        providerPaymentId,
      );
    } catch (e) {
      // El pago no es de este negocio (p. ej. ?business= alterado): no es nuestro.
      if (e instanceof MerchantPaymentNotFoundError) return false;
      if (e instanceof MerchantAuthError)
        await this.connections.markAuthError(businessId, e.message);
      throw e;
    }
    if (!remote.externalReference) return false;
    const payment = await this.prisma.payment.findFirst({
      where: { id: remote.externalReference, businessId },
    });
    if (!payment) return false;
    await this.connections.touch(businessId);

    let reactivate = false;
    let confirmed = false;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`;
      const current = await tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
        include: { booking: true },
      });

      // Monto o moneda distintos a lo que pedimos: no se confirma el turno.
      if (
        remote.status === 'approved' &&
        (remote.amountCents !== current.amountCents ||
          remote.currency !== current.currency)
      ) {
        await tx.payment.update({
          where: { id: current.id },
          data: {
            statusDetail: 'amount_mismatch',
            providerPaymentId: remote.id,
          },
        });
        this.logger.warn(
          `Pago ${remote.id} con monto distinto al esperado (${current.id})`,
        );
        return;
      }

      const next = nextPaymentStatus(current.status, remote.status);
      if (!next) {
        if (remote.statusDetail !== current.statusDetail) {
          await tx.payment.update({
            where: { id: current.id },
            data: { statusDetail: remote.statusDetail },
          });
        }
        return;
      }

      await tx.payment.update({
        where: { id: current.id },
        data: {
          status: next,
          statusDetail: remote.statusDetail,
          providerPaymentId: remote.id,
          ...(next === 'APPROVED' && {
            paidAt: remote.approvedAt ?? new Date(),
          }),
        },
      });

      if (next === 'APPROVED') {
        // Ingreso en la caja (Mercado Pago, fuera del efectivo).
        await this.cash.recordOnlinePayment(tx, current, 'INCOME');
        if (current.orderId) {
          await tx.order.updateMany({
            where: {
              id: current.orderId,
              status: { in: ['PENDING_PAYMENT', 'CANCELED'] },
            },
            data: { status: 'PAID' },
          });
        } else if (!current.booking) {
          return;
        } else if (current.booking.status === 'PENDING') {
          await tx.booking.update({
            where: { id: current.booking.id },
            data: { status: 'CONFIRMED' },
          });
          confirmed = true;
        } else if (current.booking.status === 'CANCELED') {
          // Pagó después de que se liberó el turno: se intenta confirmar fuera de la
          // transacción (si el horario se ocupó, la exclusion constraint la abortaría).
          reactivate = true;
        }
      } else if (next === 'REFUNDED') {
        await recordRefund(tx, current.id, current.amountCents, {
          reason: 'provider',
        });
        await this.cash.recordOnlinePayment(tx, current, 'EXPENSE');
      }
    });

    if (reactivate && payment.bookingId) {
      if (await this.tryReactivate(payment.bookingId)) confirmed = true;
      else await this.refundLatePayment(businessId, payment.id, remote.id);
    }
    if (confirmed && payment.bookingId)
      await this.notifications.bookingConfirmed(payment.bookingId);
    return true;
  }

  /** Libera los turnos cuyo pago no llegó a tiempo. */
  @Cron(CronExpression.EVERY_MINUTE)
  async expireHolds(now = new Date()) {
    const expired = await this.prisma.payment.findMany({
      where: {
        status: { in: ['PENDING', 'REJECTED'] },
        expiresAt: { lt: now },
      },
      select: { id: true, bookingId: true, orderId: true },
    });
    if (!expired.length) return 0;
    const ids = (values: (string | null)[]) =>
      values.filter((v): v is string => v !== null);
    await this.prisma.$transaction([
      this.prisma.payment.updateMany({
        where: {
          id: { in: expired.map((p) => p.id) },
          status: { in: ['PENDING', 'REJECTED'] },
        },
        data: { status: 'EXPIRED' },
      }),
      this.prisma.booking.updateMany({
        where: {
          id: { in: ids(expired.map((p) => p.bookingId)) },
          status: 'PENDING',
        },
        data: { status: 'CANCELED' },
      }),
      this.prisma.order.updateMany({
        where: {
          id: { in: ids(expired.map((p) => p.orderId)) },
          status: 'PENDING_PAYMENT',
        },
        data: { status: 'CANCELED' },
      }),
    ]);
    return expired.length;
  }

  /** Devolución total pedida por el negocio desde el panel. */
  async refund(businessId: string, paymentId: string, actorUserId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, businessId },
    });
    if (!payment) throw new NotFoundException('Pago inexistente');
    if (payment.status !== 'APPROVED' || !payment.providerPaymentId) {
      throw new BadRequestException('Solo se pueden devolver pagos aprobados');
    }
    const { refundId } = await this.provider.refund(
      await this.connections.accessToken(businessId),
      payment.providerPaymentId,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'REFUNDED' },
      });
      await recordRefund(tx, payment.id, payment.amountCents, {
        providerRefundId: refundId,
        reason: 'merchant',
        createdById: actorUserId,
      });
      await this.cash.recordOnlinePayment(tx, payment, 'EXPENSE');
    });
    return this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: { refunds: true },
    });
  }

  private async tryReactivate(bookingId: string) {
    try {
      await this.prisma.booking.update({
        where: { id: bookingId },
        data: { status: 'CONFIRMED' },
      });
      return true;
    } catch (e) {
      if (isOverlapViolation(e)) return false;
      throw e;
    }
  }

  private async refundLatePayment(
    businessId: string,
    paymentId: string,
    providerPaymentId: string,
  ) {
    try {
      const { refundId } = await this.provider.refund(
        await this.connections.accessToken(businessId),
        providerPaymentId,
      );
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.update({
          where: { id: paymentId },
          data: { status: 'REFUNDED', statusDetail: 'late_payment_slot_taken' },
        });
        await recordRefund(tx, paymentId, updated.amountCents, {
          providerRefundId: refundId,
          reason: 'late_payment_slot_taken',
        });
        await this.cash.recordOnlinePayment(tx, updated, 'EXPENSE');
      });
    } catch (e) {
      // Queda aprobado con la marca para que el negocio lo devuelva a mano.
      this.logger.error(
        `No se pudo devolver el pago tardío ${paymentId}: ${(e as Error).message}`,
      );
      await this.prisma.payment.update({
        where: { id: paymentId },
        data: { statusDetail: 'late_payment_refund_pending' },
      });
    }
  }
}

/**
 * Registra la devolución total de un pago una sola vez: la confirmación puede
 * llegar por webhook antes o después de que termine el pedido de devolución.
 */
async function recordRefund(
  tx: Prisma.TransactionClient,
  paymentId: string,
  amountCents: number,
  data: { providerRefundId?: string; reason: string; createdById?: string },
) {
  const existing = await tx.paymentRefund.findFirst({ where: { paymentId } });
  if (!existing) {
    await tx.paymentRefund.create({
      data: { paymentId, amountCents, ...data },
    });
  } else if (data.providerRefundId || data.createdById) {
    // Completa con lo que sabe quien pidió la devolución.
    await tx.paymentRefund.update({ where: { id: existing.id }, data });
  }
}
