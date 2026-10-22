import { Logger, NotFoundException } from '@nestjs/common';
import { BillingCycle } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import {
  BillingProvider,
  CheckoutRequest,
  firstHeader,
  InvalidWebhookSignatureError,
  ParsedWebhook,
  ProviderPayment,
  ProviderPaymentStatus,
  ProviderSubscription,
  ProviderSubscriptionStatus,
  WebhookRequest,
} from './billing-provider';

interface FakeSubscription {
  id: string;
  status: ProviderSubscriptionStatus;
  externalReference: string;
  reason: string;
  payerEmail: string;
  amountCents: number;
  currency: string;
  cycle: BillingCycle;
  startsAt: Date;
  backUrl: string;
}

export interface FakeWebhookBody {
  id: string;
  topic: 'subscription' | 'payment';
  resourceId: string;
}

/**
 * Proveedor simulado para desarrollo y pruebas (BILLING_PROVIDER=fake): guarda
 * todo en memoria y notifica a nuestro propio webhook por HTTP, firmado, igual
 * que lo haría Mercado Pago. Se reinicia con la API.
 */
export class FakeBillingProvider implements BillingProvider {
  readonly name = 'fake';
  private readonly logger = new Logger(FakeBillingProvider.name);
  private readonly subscriptions = new Map<string, FakeSubscription>();
  private readonly payments = new Map<string, ProviderPayment>();

  constructor(
    private readonly webhookSecret: string,
    private readonly webhookUrl: string,
    private readonly checkoutBaseUrl: string,
  ) {}

  createCheckout(req: CheckoutRequest) {
    const id = `fake_sub_${randomBytes(8).toString('hex')}`;
    this.subscriptions.set(id, {
      id,
      status: 'pending',
      externalReference: req.checkoutId,
      reason: req.reason,
      payerEmail: req.payerEmail,
      amountCents: req.amountCents,
      currency: req.currency,
      cycle: req.cycle,
      startsAt: req.startsAt,
      backUrl: req.backUrl,
    });
    return Promise.resolve({
      providerSubscriptionId: id,
      checkoutUrl: `${this.checkoutBaseUrl}/simulador-pago/${id}`,
    });
  }

  getSubscription(id: string): Promise<ProviderSubscription> {
    const s = this.find(id);
    return Promise.resolve({
      id: s.id,
      status: s.status,
      externalReference: s.externalReference,
    });
  }

  getPayment(id: string): Promise<ProviderPayment> {
    const p = this.payments.get(id);
    if (!p) throw new NotFoundException('Pago simulado inexistente');
    return Promise.resolve({ ...p });
  }

  updateAmount(subscriptionId: string, amountCents: number) {
    this.find(subscriptionId).amountCents = amountCents;
    return Promise.resolve();
  }

  setStatus(
    subscriptionId: string,
    status: 'authorized' | 'paused' | 'cancelled',
  ) {
    this.find(subscriptionId).status = status;
    return Promise.resolve();
  }

  parseWebhook(req: WebhookRequest): ParsedWebhook | null {
    const signature = firstHeader(req.headers['x-fake-signature']) ?? '';
    const body = req.body as FakeWebhookBody;
    const expected = this.sign(body);
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new InvalidWebhookSignatureError();
    return {
      eventKey: body.id,
      topic: body.topic,
      resourceId: body.resourceId,
    };
  }

  // ——— Acciones del simulador (pantalla /simulador-pago y pruebas) ———

  describe(id: string) {
    const s = this.find(id);
    return {
      id: s.id,
      status: s.status,
      reason: s.reason,
      payerEmail: s.payerEmail,
      amountCents: s.amountCents,
      currency: s.currency,
      cycle: s.cycle,
      startsAt: s.startsAt,
      backUrl: s.backUrl,
    };
  }

  /** El dueño autoriza el débito; si el primer cobro ya venció, se cobra en el momento. */
  async authorize(id: string, firstCharge: 'approved' | 'rejected') {
    const s = this.find(id);
    if (s.status !== 'pending')
      throw new NotFoundException('El checkout ya fue procesado');
    s.status = 'authorized';
    await this.notify('subscription', s.id);
    if (s.startsAt.getTime() <= Date.now()) await this.charge(id, firstCharge);
  }

  /** Cobro del período (el primero o una renovación). */
  async charge(id: string, result: 'approved' | 'rejected') {
    const s = this.find(id);
    const status: ProviderPaymentStatus =
      s.status === 'authorized' ? result : 'rejected';
    const payment: ProviderPayment = {
      id: `fake_pay_${randomBytes(8).toString('hex')}`,
      subscriptionId: s.id,
      status,
      amountCents: s.amountCents,
      currency: s.currency,
      date: new Date(),
      failureReason:
        status === 'rejected' ? 'cc_rejected_insufficient_amount' : null,
    };
    this.payments.set(payment.id, payment);
    await this.notify('payment', payment.id);
    return payment;
  }

  async refund(paymentId: string) {
    const p = this.payments.get(paymentId);
    if (!p) throw new NotFoundException('Pago simulado inexistente');
    p.status = 'refunded';
    await this.notify('payment', p.id);
  }

  /** Firma usada por el webhook simulado (también la usan las pruebas para reenviar). */
  sign(body: FakeWebhookBody) {
    return createHmac('sha256', this.webhookSecret)
      .update(JSON.stringify(body))
      .digest('hex');
  }

  private async notify(topic: FakeWebhookBody['topic'], resourceId: string) {
    const body: FakeWebhookBody = {
      id: `evt_${randomBytes(8).toString('hex')}`,
      topic,
      resourceId,
    };
    try {
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-fake-signature': this.sign(body),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok)
        this.logger.warn(`Webhook simulado ${topic} → ${res.status}`);
    } catch (e) {
      this.logger.warn(
        `No se pudo notificar el webhook simulado: ${(e as Error).message}`,
      );
    }
  }

  private find(id: string) {
    const s = this.subscriptions.get(id);
    if (!s) throw new NotFoundException('Suscripción simulada inexistente');
    return s;
  }
}
