import type { WebhookRequest } from '../../billing/providers/billing-provider';

/**
 * Cobros de reservas en la cuenta del propio negocio (flujo B del plan maestro).
 * Cada llamada usa el token OAuth de ese negocio: TURNIX nunca cobra con una
 * credencial global en nombre de los comercios.
 */

export const MERCHANT_PROVIDER = Symbol('MERCHANT_PROVIDER');

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  providerUserId: string;
  liveMode: boolean;
}

export interface PreferenceRequest {
  /** Nuestro id de Payment; vuelve como externalReference. */
  paymentId: string;
  title: string;
  amountCents: number;
  currency: string;
  payer: { email: string | null; name: string };
  expiresAt: Date;
  notificationUrl: string;
  backUrl: string;
}

export type MerchantPaymentStatus =
  'approved' | 'pending' | 'rejected' | 'cancelled' | 'refunded';

export interface MerchantPayment {
  id: string;
  externalReference: string | null;
  status: MerchantPaymentStatus;
  statusDetail: string | null;
  amountCents: number;
  currency: string;
  approvedAt: Date | null;
}

export interface MerchantWebhook {
  eventKey: string;
  paymentId: string;
}

export interface MerchantProvider {
  readonly name: string;
  authorizationUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<OAuthTokens>;
  refresh(refreshToken: string): Promise<OAuthTokens>;
  createPreference(
    accessToken: string,
    req: PreferenceRequest,
  ): Promise<{ preferenceId: string; checkoutUrl: string }>;
  getPayment(accessToken: string, paymentId: string): Promise<MerchantPayment>;
  refund(
    accessToken: string,
    paymentId: string,
    amountCents?: number,
  ): Promise<{ refundId: string }>;
  /** Valida la firma; null si no es una notificación de pagos. */
  parseWebhook(req: WebhookRequest): MerchantWebhook | null;
}

/** El proveedor rechazó el token (vencido o revocado por el comercio). */
export class MerchantAuthError extends Error {}

/** El pago no existe en la cuenta de ese comercio (no es suyo). */
export class MerchantPaymentNotFoundError extends Error {}
