import { OnlinePaymentMode, PaymentKind, PaymentStatus } from '@prisma/client';
import type { MerchantPaymentStatus } from './providers/merchant-provider';

export interface PaymentRequirement {
  kind: PaymentKind;
  amountCents: number;
}

/**
 * Cuánto cobrar online al reservar un servicio. Sin cobro si el negocio no lo
 * activó, no tiene Mercado Pago conectado o su plan no incluye cobros online.
 */
export function paymentRequirement(opts: {
  mode: OnlinePaymentMode;
  connected: boolean;
  planAllows: boolean;
  service: { priceCents: number; depositCents: number };
}): PaymentRequirement | null {
  if (opts.mode === 'OFF' || !opts.connected || !opts.planAllows) return null;
  if (opts.mode === 'FULL') {
    return opts.service.priceCents > 0
      ? { kind: 'FULL', amountCents: opts.service.priceCents }
      : null;
  }
  return opts.service.depositCents > 0
    ? { kind: 'DEPOSIT', amountCents: opts.service.depositCents }
    : null;
}

/** Nuevo estado del Payment según lo que informa el proveedor (null = sin cambio). */
export function nextPaymentStatus(
  current: PaymentStatus,
  remote: MerchantPaymentStatus,
): PaymentStatus | null {
  switch (remote) {
    case 'approved':
      // Un pago aprobado se registra aunque el turno ya haya vencido (se devuelve si no se puede confirmar).
      return current === 'APPROVED' || current === 'REFUNDED'
        ? null
        : 'APPROVED';
    case 'rejected':
      // El cliente puede reintentar con otro medio mientras el turno siga reservado.
      return current === 'PENDING' ? 'REJECTED' : null;
    case 'refunded':
      return current === 'APPROVED' ? 'REFUNDED' : null;
    default:
      return null; // pendiente o cancelado por el pagador: se espera al vencimiento
  }
}
