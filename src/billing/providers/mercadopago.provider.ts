import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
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

const API = 'https://api.mercadopago.com';
/** Notificaciones con firma más vieja que esto se rechazan (anti-replay). */
const MAX_SIGNATURE_AGE_MS = 15 * 60 * 1000;

const toAmount = (cents: number) => Math.round(cents) / 100;
const toCents = (amount: number) => Math.round(amount * 100);

interface MpPreapproval {
  id: string;
  status: ProviderSubscriptionStatus;
  external_reference?: string | null;
  init_point?: string;
}

interface MpAuthorizedPayment {
  id: number | string;
  preapproval_id: string;
  transaction_amount: number;
  currency_id: string;
  date_created: string;
  debit_date?: string;
  status?: string;
  payment?: { id?: number; status?: string; status_detail?: string } | null;
  rejection_code?: string;
}

/**
 * Suscripciones de Mercado Pago ("preapproval" sin plan asociado) con la cuenta
 * cobradora de TURNIX. Antes de producción validar en sandbox el producto
 * habilitado para la cuenta y los estados reales de authorized_payments.
 */
export class MercadoPagoBillingProvider implements BillingProvider {
  readonly name = 'mercadopago';
  private readonly logger = new Logger(MercadoPagoBillingProvider.name);

  constructor(
    private readonly accessToken: string,
    private readonly webhookSecret: string,
  ) {}

  async createCheckout(req: CheckoutRequest) {
    const yearly = req.cycle === 'YEARLY';
    const res = await this.request<MpPreapproval>('POST', '/preapproval', {
      reason: req.reason,
      external_reference: req.checkoutId,
      payer_email: req.payerEmail,
      back_url: req.backUrl,
      status: 'pending',
      auto_recurring: {
        frequency: yearly ? 12 : 1,
        frequency_type: 'months',
        transaction_amount: toAmount(req.amountCents),
        currency_id: req.currency,
        // Mercado Pago no acepta fechas pasadas.
        start_date: new Date(
          Math.max(req.startsAt.getTime(), Date.now() + 60_000),
        ).toISOString(),
      },
    });
    if (!res.init_point) throw new Error('Mercado Pago no devolvió init_point');
    return { providerSubscriptionId: res.id, checkoutUrl: res.init_point };
  }

  async getSubscription(id: string): Promise<ProviderSubscription> {
    const res = await this.request<MpPreapproval>(
      'GET',
      `/preapproval/${encodeURIComponent(id)}`,
    );
    return {
      id: res.id,
      status: res.status,
      externalReference: res.external_reference ?? null,
    };
  }

  async getPayment(id: string): Promise<ProviderPayment> {
    const res = await this.request<MpAuthorizedPayment>(
      'GET',
      `/authorized_payments/${encodeURIComponent(id)}`,
    );
    return {
      id: String(res.id),
      subscriptionId: res.preapproval_id,
      status: mapPaymentStatus(res.payment?.status ?? res.status),
      amountCents: toCents(res.transaction_amount),
      currency: res.currency_id,
      date: new Date(res.debit_date ?? res.date_created),
      failureReason: res.payment?.status_detail ?? res.rejection_code ?? null,
    };
  }

  async updateAmount(subscriptionId: string, amountCents: number) {
    await this.request(
      'PUT',
      `/preapproval/${encodeURIComponent(subscriptionId)}`,
      {
        auto_recurring: { transaction_amount: toAmount(amountCents) },
      },
    );
  }

  async setStatus(
    subscriptionId: string,
    status: 'authorized' | 'paused' | 'cancelled',
  ) {
    await this.request(
      'PUT',
      `/preapproval/${encodeURIComponent(subscriptionId)}`,
      { status },
    );
  }

  /**
   * Firma de Mercado Pago: header x-signature "ts=…,v1=…" con
   * HMAC-SHA256(secret, "id:{data.id};request-id:{x-request-id};ts:{ts};").
   */
  parseWebhook(req: WebhookRequest): ParsedWebhook | null {
    const body = (req.body ?? {}) as {
      id?: string | number;
      type?: string;
      action?: string;
      data?: { id?: string };
    };
    const rawId = asString(req.query['data.id']) || (body.data?.id ?? '');
    const dataId = /^[a-z0-9]+$/i.test(rawId) ? rawId.toLowerCase() : rawId;

    const signature = firstHeader(req.headers['x-signature']) ?? '';
    const requestId = firstHeader(req.headers['x-request-id']) ?? '';
    const parts = Object.fromEntries(
      signature.split(',').map((p) => p.trim().split('=') as [string, string]),
    );
    const { ts, v1 } = parts;
    if (!ts || !v1 || !dataId) throw new InvalidWebhookSignatureError();

    const manifest = `id:${dataId};${requestId ? `request-id:${requestId};` : ''}ts:${ts};`;
    const expected = createHmac('sha256', this.webhookSecret)
      .update(manifest)
      .digest('hex');
    if (!safeEqual(expected, v1)) throw new InvalidWebhookSignatureError();
    const tsMs = Number(ts) < 1e12 ? Number(ts) * 1000 : Number(ts);
    if (Math.abs(Date.now() - tsMs) > MAX_SIGNATURE_AGE_MS)
      throw new InvalidWebhookSignatureError();

    const type =
      body.type ?? (asString(req.query.type) || asString(req.query.topic));
    const topic =
      type === 'subscription_preapproval'
        ? 'subscription'
        : type === 'subscription_authorized_payment'
          ? 'payment'
          : null;
    if (!topic) return null;
    return {
      eventKey: body.id
        ? String(body.id)
        : `${type}:${dataId}:${body.action ?? ''}:${ts}`,
      topic,
      resourceId: dataId,
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      this.logger.error(
        `Mercado Pago ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`,
      );
      throw new Error(`Mercado Pago respondió ${res.status}`);
    }
    return (await res.json()) as T;
  }
}

function mapPaymentStatus(status: string | undefined): ProviderPaymentStatus {
  switch (status) {
    case 'approved':
    case 'processed':
      return 'approved';
    case 'rejected':
    case 'cancelled':
    case 'recycling':
      return 'rejected';
    case 'refunded':
    case 'charged_back':
      return 'refunded';
    default:
      return 'pending';
  }
}

const asString = (v: unknown) => (typeof v === 'string' ? v : '');

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
