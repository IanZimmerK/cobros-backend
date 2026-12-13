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
  /** Fecha de creación del pago (si no hay aprobación todavía). */
  createdAt?: Date | null;
  /** Cuenta que recibe el dinero. Solo es un ingreso si es la del negocio. */
  collectorId?: string | null;
  /** account_fund (transferencia desde banco o billetera), money_transfer (entre cuentas de MP), regular_payment… */
  operationType?: string | null;
  paymentMethodId?: string | null;
  /** INTER_PSP, INTRA_PSP, POINT, QR… */
  channel?: string | null;
  /** Código que figura en el comprobante: COELSA para transferencias, o el N.° de operación. */
  operationCode?: string | null;
  /** Quién pagó, solo cuando el proveedor lo identifica (pagos entre cuentas de MP). */
  payer?: {
    name: string | null;
    email: string | null;
    taxId: string | null;
  } | null;
}

export interface MerchantWebhook {
  eventKey: string;
  paymentId: string;
  /** Cuenta del comercio a la que se refiere el aviso (user_id de Mercado Pago). */
  accountUserId?: string | null;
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
  /** Pagos de la cuenta desde una fecha (respaldo si se pierde un aviso). */
  listPayments(accessToken: string, since: Date): Promise<MerchantPayment[]>;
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
