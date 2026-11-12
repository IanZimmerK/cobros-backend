import { Logger } from '@nestjs/common';
import type { WebhookRequest } from '../../billing/providers/billing-provider';
import {
  isLegacyIpn,
  verifyMercadoPagoNotification,
} from '../../common/mercadopago/signature';
import {
  MerchantAuthError,
  MerchantPaymentNotFoundError,
  MerchantPayment,
  MerchantPaymentStatus,
  MerchantProvider,
  MerchantWebhook,
  OAuthTokens,
  PreferenceRequest,
} from './merchant-provider';

const API = 'https://api.mercadopago.com';
const AUTH = 'https://auth.mercadopago.com/authorization';

const toAmount = (cents: number) => Math.round(cents) / 100;
const toCents = (amount: number) => Math.round(amount * 100);

interface MpTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: number | string;
  live_mode: boolean;
}

interface MpPayment {
  id: number | string;
  status: string;
  status_detail?: string;
  external_reference?: string | null;
  transaction_amount: number;
  currency_id: string;
  date_approved?: string | null;
}

/**
 * Mercado Pago con OAuth (Authorization Code) de la aplicación TURNIX
 * (MP_APP_CLIENT_ID / MP_APP_CLIENT_SECRET) y Checkout Pro con el token de cada
 * negocio. Validar en sandbox antes de producción (punto 12 del plan maestro).
 */
export class MercadoPagoMerchantProvider implements MerchantProvider {
  readonly name = 'mercadopago';
  private readonly logger = new Logger(MercadoPagoMerchantProvider.name);

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly webhookSecret: string,
  ) {}

  authorizationUrl(state: string, redirectUri: string) {
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      platform_id: 'mp',
      state,
      redirect_uri: redirectUri,
    });
    return `${AUTH}?${params.toString()}`;
  }

  exchangeCode(code: string, redirectUri: string) {
    return this.token({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
  }

  refresh(refreshToken: string) {
    return this.token({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  async createPreference(accessToken: string, req: PreferenceRequest) {
    const res = await this.request<{ id: string; init_point: string }>(
      accessToken,
      'POST',
      '/checkout/preferences',
      {
        items: [
          {
            id: req.paymentId,
            title: req.title,
            quantity: 1,
            unit_price: toAmount(req.amountCents),
            currency_id: req.currency,
          },
        ],
        payer: {
          name: req.payer.name,
          ...(req.payer.email && { email: req.payer.email }),
        },
        external_reference: req.paymentId,
        notification_url: req.notificationUrl,
        back_urls: {
          success: req.backUrl,
          pending: req.backUrl,
          failure: req.backUrl,
        },
        auto_return: 'approved',
        expires: true,
        expiration_date_to: req.expiresAt.toISOString(),
        // Fuera del tiempo de espera el turno se libera: no aceptar medios de pago diferidos.
        payment_methods: {
          excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }],
        },
      },
    );
    return { preferenceId: res.id, checkoutUrl: res.init_point };
  }

  async getPayment(
    accessToken: string,
    paymentId: string,
  ): Promise<MerchantPayment> {
    const p = await this.request<MpPayment>(
      accessToken,
      'GET',
      `/v1/payments/${encodeURIComponent(paymentId)}`,
    );
    return {
      id: String(p.id),
      externalReference: p.external_reference ?? null,
      status: mapStatus(p.status),
      statusDetail: p.status_detail ?? null,
      amountCents: toCents(p.transaction_amount),
      currency: p.currency_id,
      approvedAt: p.date_approved ? new Date(p.date_approved) : null,
    };
  }

  async refund(accessToken: string, paymentId: string, amountCents?: number) {
    const res = await this.request<{ id: number | string }>(
      accessToken,
      'POST',
      `/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
      amountCents === undefined ? {} : { amount: toAmount(amountCents) },
    );
    return { refundId: String(res.id) };
  }

  parseWebhook(req: WebhookRequest): MerchantWebhook | null {
    if (isLegacyIpn(req)) return null;
    const n = verifyMercadoPagoNotification(req, this.webhookSecret);
    return n.type === 'payment'
      ? { eventKey: n.eventKey, paymentId: n.dataId }
      : null;
  }

  private async token(body: Record<string, string>): Promise<OAuthTokens> {
    const res = await fetch(`${API}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        ...body,
      }),
    });
    if (!res.ok) {
      this.logger.warn(`OAuth Mercado Pago → ${res.status}`);
      throw new MerchantAuthError('Mercado Pago rechazó la autorización');
    }
    const t = (await res.json()) as MpTokenResponse;
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      providerUserId: String(t.user_id),
      liveMode: t.live_mode,
    };
  }

  private async request<T>(
    accessToken: string,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401)
      throw new MerchantAuthError('Token de Mercado Pago inválido o revocado');
    if (res.status === 404)
      throw new MerchantPaymentNotFoundError(
        'Recurso inexistente en la cuenta',
      );
    if (!res.ok) {
      // No se loguea el cuerpo completo: puede traer datos del pagador.
      this.logger.error(
        `Mercado Pago ${method} ${path.split('/').slice(0, 3).join('/')} → ${res.status}`,
      );
      throw new Error(`Mercado Pago respondió ${res.status}`);
    }
    return (await res.json()) as T;
  }
}

function mapStatus(status: string): MerchantPaymentStatus {
  switch (status) {
    case 'approved':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    case 'refunded':
    case 'charged_back':
      return 'refunded';
    default:
      return 'pending'; // pending, in_process, authorized, in_mediation
  }
}
