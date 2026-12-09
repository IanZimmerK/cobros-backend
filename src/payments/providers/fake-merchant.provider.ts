import { Logger, NotFoundException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import {
  firstHeader,
  InvalidWebhookSignatureError,
  type WebhookRequest,
} from '../../billing/providers/billing-provider';
import {
  MerchantAuthError,
  MerchantPaymentNotFoundError,
  MerchantPayment,
  MerchantProvider,
  MerchantWebhook,
  OAuthTokens,
  PreferenceRequest,
} from './merchant-provider';

interface FakeAccount {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

interface FakePreference extends PreferenceRequest {
  id: string;
  /** Cuenta del comercio que creó la preferencia: el pago se acredita ahí. */
  ownerUserId: string;
}

interface FakeMerchantPayment extends MerchantPayment {
  ownerUserId: string;
}

export interface FakeMerchantWebhookBody {
  id: string;
  type: 'payment';
  paymentId: string;
  accountUserId?: string;
}

export interface FakeTransfer {
  amountCents: number;
  /** Código COELSA del comprobante. Por defecto, uno al azar. */
  operationCode?: string;
  /** INTER_PSP (desde banco o billetera) o INTRA_PSP (entre cuentas de MP). */
  channel?: 'INTER_PSP' | 'INTRA_PSP' | 'POINT';
  payerName?: string;
  payerTaxId?: string;
}

const TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * Mercado Pago simulado para desarrollo y pruebas (PAYMENTS_PROVIDER=fake).
 * Respeta el aislamiento real: un pago solo se puede consultar con el token
 * de la cuenta que lo cobró. Todo vive en memoria.
 */
export class FakeMerchantProvider implements MerchantProvider {
  readonly name = 'fake';
  private readonly logger = new Logger(FakeMerchantProvider.name);
  private readonly accountsByToken = new Map<string, FakeAccount>();
  private readonly accountsByRefresh = new Map<string, FakeAccount>();
  private readonly codes = new Map<string, string>();
  private readonly preferences = new Map<string, FakePreference>();
  private readonly payments = new Map<string, FakeMerchantPayment>();

  constructor(
    private readonly webhookSecret: string,
    private readonly frontendUrl: string,
  ) {}

  authorizationUrl(state: string, redirectUri: string) {
    const params = new URLSearchParams({ state, redirect_uri: redirectUri });
    return `${this.frontendUrl}/simulador-mp/autorizar?${params.toString()}`;
  }

  /** El comercio "inicia sesión" en el simulador con una cuenta y autoriza. */
  issueCode(accountUserId: string) {
    const code = `fake_code_${randomBytes(8).toString('hex')}`;
    this.codes.set(code, accountUserId);
    return code;
  }

  exchangeCode(code: string): Promise<OAuthTokens> {
    const userId = this.codes.get(code);
    if (!userId) throw new MerchantAuthError('Código de autorización inválido');
    this.codes.delete(code);
    return Promise.resolve(this.issueTokens(userId));
  }

  refresh(refreshToken: string): Promise<OAuthTokens> {
    const account = this.accountsByRefresh.get(refreshToken);
    if (!account) throw new MerchantAuthError('Refresh token inválido');
    this.accountsByToken.delete(account.accessToken);
    this.accountsByRefresh.delete(refreshToken);
    return Promise.resolve(this.issueTokens(account.userId));
  }

  createPreference(accessToken: string, req: PreferenceRequest) {
    const account = this.account(accessToken);
    const id = `fake_pref_${randomBytes(8).toString('hex')}`;
    this.preferences.set(id, { ...req, id, ownerUserId: account.userId });
    return Promise.resolve({
      preferenceId: id,
      checkoutUrl: `${this.frontendUrl}/simulador-pago-reserva/${id}`,
    });
  }

  getPayment(accessToken: string, paymentId: string): Promise<MerchantPayment> {
    const account = this.account(accessToken);
    const p = this.payments.get(paymentId);
    if (!p || p.ownerUserId !== account.userId)
      throw new MerchantPaymentNotFoundError('Pago inexistente');
    return Promise.resolve(this.view(p));
  }

  listPayments(accessToken: string, since: Date): Promise<MerchantPayment[]> {
    const account = this.account(accessToken);
    return Promise.resolve(
      [...this.payments.values()]
        .filter(
          (p) =>
            p.ownerUserId === account.userId &&
            (p.createdAt ?? p.approvedAt ?? new Date(0)) >= since,
        )
        .map((p) => this.view(p)),
    );
  }

  private view(p: FakeMerchantPayment): MerchantPayment {
    const { ownerUserId: _owner, ...rest } = p;
    void _owner;
    return { ...rest };
  }

  /**
   * Simula una transferencia que entra a la cuenta del comercio y devuelve el
   * aviso firmado, como lo mandaría Mercado Pago.
   */
  receiveTransfer(accountUserId: string, t: FakeTransfer) {
    const now = new Date();
    const id = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const channel = t.channel ?? 'INTER_PSP';
    const payment: FakeMerchantPayment = {
      id,
      externalReference: null,
      status: 'approved',
      statusDetail: 'accredited',
      amountCents: t.amountCents,
      currency: 'ARS',
      approvedAt: now,
      createdAt: now,
      collectorId: accountUserId,
      operationType:
        channel === 'POINT'
          ? 'regular_payment'
          : channel === 'INTRA_PSP'
            ? 'money_transfer'
            : 'account_fund',
      paymentMethodId: channel === 'POINT' ? 'debvisa' : 'cvu',
      channel,
      operationCode:
        channel === 'INTRA_PSP'
          ? id
          : (t.operationCode ?? randomBytes(12).toString('hex').toUpperCase()),
      payer:
        t.payerName || t.payerTaxId
          ? {
              name: t.payerName ?? null,
              email: null,
              taxId: t.payerTaxId ?? null,
            }
          : null,
      ownerUserId: accountUserId,
    };
    this.payments.set(id, payment);
    const body: FakeMerchantWebhookBody = {
      id: `evt_${randomBytes(8).toString('hex')}`,
      type: 'payment',
      paymentId: id,
      accountUserId,
    };
    return {
      payment: this.view(payment),
      webhook: { body, signature: this.sign(body) },
    };
  }

  async refund(accessToken: string, paymentId: string) {
    const account = this.account(accessToken);
    const p = this.payments.get(paymentId);
    if (!p || p.ownerUserId !== account.userId)
      throw new NotFoundException('Pago inexistente');
    p.status = 'refunded';
    await this.notify(p);
    return { refundId: `fake_ref_${randomBytes(6).toString('hex')}` };
  }

  parseWebhook(req: WebhookRequest): MerchantWebhook | null {
    const body = req.body as FakeMerchantWebhookBody;
    const a = Buffer.from(this.sign(body));
    const b = Buffer.from(firstHeader(req.headers['x-fake-signature']) ?? '');
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new InvalidWebhookSignatureError();
    return body.type === 'payment'
      ? {
          eventKey: body.id,
          paymentId: body.paymentId,
          accountUserId: body.accountUserId ?? null,
        }
      : null;
  }

  // ——— Simulador (pantallas /simulador-mp y /simulador-pago-reserva, y pruebas) ———

  describePreference(id: string) {
    const p = this.preferences.get(id);
    if (!p) throw new NotFoundException('Preferencia inexistente');
    return {
      id: p.id,
      title: p.title,
      amountCents: p.amountCents,
      currency: p.currency,
      payer: p.payer,
      expiresAt: p.expiresAt,
      backUrl: p.backUrl,
      expired: p.expiresAt.getTime() < Date.now(),
    };
  }

  async pay(preferenceId: string, result: 'approved' | 'rejected') {
    const pref = this.preferences.get(preferenceId);
    if (!pref) throw new NotFoundException('Preferencia inexistente');
    const payment: FakeMerchantPayment = {
      id: `fake_mp_${randomBytes(8).toString('hex')}`,
      externalReference: pref.paymentId,
      status: result,
      statusDetail:
        result === 'approved'
          ? 'accredited'
          : 'cc_rejected_insufficient_amount',
      amountCents: pref.amountCents,
      currency: pref.currency,
      approvedAt: result === 'approved' ? new Date() : null,
      ownerUserId: pref.ownerUserId,
    };
    this.payments.set(payment.id, payment);
    await this.notify(payment, pref.notificationUrl);
    return { paymentId: payment.id, backUrl: pref.backUrl };
  }

  sign(body: FakeMerchantWebhookBody) {
    return createHmac('sha256', this.webhookSecret)
      .update(JSON.stringify(body))
      .digest('hex');
  }

  private notificationUrls = new Map<string, string>();

  private async notify(payment: FakeMerchantPayment, url?: string) {
    if (url) this.notificationUrls.set(payment.id, url);
    const target = url ?? this.notificationUrls.get(payment.id);
    if (!target) return;
    const body: FakeMerchantWebhookBody = {
      id: `evt_${randomBytes(8).toString('hex')}`,
      type: 'payment',
      paymentId: payment.id,
    };
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-fake-signature': this.sign(body),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) this.logger.warn(`Webhook simulado de pago → ${res.status}`);
    } catch (e) {
      this.logger.warn(
        `No se pudo notificar el pago simulado: ${(e as Error).message}`,
      );
    }
  }

  private issueTokens(userId: string): OAuthTokens {
    const account: FakeAccount = {
      userId,
      accessToken: `fake_at_${randomBytes(12).toString('hex')}`,
      refreshToken: `fake_rt_${randomBytes(12).toString('hex')}`,
    };
    this.accountsByToken.set(account.accessToken, account);
    this.accountsByRefresh.set(account.refreshToken, account);
    return {
      accessToken: account.accessToken,
      refreshToken: account.refreshToken,
      expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
      providerUserId: userId,
      liveMode: false,
    };
  }

  private account(accessToken: string) {
    const account = this.accountsByToken.get(accessToken);
    if (!account) throw new MerchantAuthError('Token inválido');
    return account;
  }
}
