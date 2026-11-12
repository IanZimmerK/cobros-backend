import { BillingCycle } from '@prisma/client';

/**
 * Proveedor de cobro recurrente de la suscripción TURNIX. Cobra en la cuenta de
 * TURNIX, nunca en la de los comercios (flujo A del plan maestro).
 * Todo lo que llega por webhook se vuelve a consultar con getSubscription/getPayment:
 * el contenido de la notificación nunca se toma como verdad.
 */

export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER');

export type ProviderSubscriptionStatus =
  'pending' | 'authorized' | 'paused' | 'cancelled';
export type ProviderPaymentStatus =
  'approved' | 'rejected' | 'pending' | 'refunded';

export interface CheckoutRequest {
  /** Nuestro id de SubscriptionCheckout; vuelve como externalReference. */
  checkoutId: string;
  reason: string;
  payerEmail: string;
  amountCents: number;
  currency: string;
  cycle: BillingCycle;
  /** Fecha del primer cobro. */
  startsAt: Date;
  backUrl: string;
}

export interface ProviderSubscription {
  id: string;
  status: ProviderSubscriptionStatus;
  externalReference: string | null;
}

export interface ProviderPayment {
  id: string;
  subscriptionId: string;
  status: ProviderPaymentStatus;
  amountCents: number;
  currency: string;
  date: Date;
  failureReason: string | null;
}

export interface WebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, unknown>;
  body: unknown;
}

export interface ParsedWebhook {
  /** Identifica la notificación para descartar duplicados. */
  eventKey: string;
  topic: 'subscription' | 'payment';
  resourceId: string;
}

export interface BillingProvider {
  readonly name: string;
  createCheckout(
    req: CheckoutRequest,
  ): Promise<{ providerSubscriptionId: string; checkoutUrl: string }>;
  getSubscription(id: string): Promise<ProviderSubscription>;
  getPayment(id: string): Promise<ProviderPayment>;
  updateAmount(subscriptionId: string, amountCents: number): Promise<void>;
  setStatus(
    subscriptionId: string,
    status: 'authorized' | 'paused' | 'cancelled',
  ): Promise<void>;
  /**
   * Valida el origen (firma) y extrae qué recurso cambió. Lanza si la firma es
   * inválida; devuelve null si es un tópico que no nos interesa.
   */
  parseWebhook(req: WebhookRequest): ParsedWebhook | null;
}

/** El proveedor no aceptó al pagador (email que no corresponde a una cuenta válida). */
export class PayerRejectedError extends Error {
  constructor() {
    super('El proveedor rechazó al pagador');
  }
}

export class InvalidWebhookSignatureError extends Error {
  constructor() {
    super('Firma de webhook inválida');
  }
}

export const firstHeader = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;
