import { normalizeOperationCode } from '../collections/operation-code';

export interface CandidatePayment {
  id: string;
  providerPaymentId: string | null;
  operationCode: string | null;
  amountCents: number;
  receivedAt: Date;
}

export type Verdict =
  | {
      kind: 'matched';
      paymentId: string;
      method: 'RECEIPT_CODE' | 'AMOUNT_AND_TIME';
    }
  | { kind: 'reused'; paymentId: string; otherReceiptId: string }
  | { kind: 'amount_mismatch'; paymentId: string }
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; paymentIds: string[] }
  | { kind: 'unreadable' };

/** Ventana para buscar el pago por monto y hora cuando el comprobante no trae código. */
export const TIME_WINDOW_MS = 20 * 60 * 1000;

/** ¿El código del comprobante es el de este pago? (COELSA o N.° de operación de MP). */
export function codeMatches(code: string, p: CandidatePayment) {
  const c = normalizeOperationCode(code);
  if (!c) return false;
  if (p.operationCode && normalizeOperationCode(p.operationCode) === c)
    return true;
  return (
    !!p.providerPaymentId && c === normalizeOperationCode(p.providerPaymentId)
  );
}

/**
 * Contrasta un comprobante con los pagos reales de la cuenta (antifraude):
 * - con código: tiene que existir un pago con ese código y el mismo importe;
 * - sin código: un único pago del mismo importe cerca de esa hora;
 * - un pago ya respaldado por otro comprobante es un comprobante reutilizado.
 * `usedBy`: pagos ya respaldados → id del comprobante.
 */
export function verify(
  receipt: {
    operationCode: string | null;
    amountCents: number | null;
    paidAt: Date | null;
  },
  payments: CandidatePayment[],
  usedBy: Map<string, string>,
): Verdict {
  const check = (
    p: CandidatePayment,
    method: 'RECEIPT_CODE' | 'AMOUNT_AND_TIME',
  ): Verdict => {
    const other = usedBy.get(p.id);
    if (other)
      return { kind: 'reused', paymentId: p.id, otherReceiptId: other };
    if (receipt.amountCents !== null && receipt.amountCents !== p.amountCents)
      return { kind: 'amount_mismatch', paymentId: p.id };
    return { kind: 'matched', paymentId: p.id, method };
  };

  if (receipt.operationCode && normalizeOperationCode(receipt.operationCode)) {
    const hit = payments.find((p) => codeMatches(receipt.operationCode!, p));
    return hit ? check(hit, 'RECEIPT_CODE') : { kind: 'not_found' };
  }
  if (receipt.amountCents === null) return { kind: 'unreadable' };
  const near = payments.filter(
    (p) =>
      p.amountCents === receipt.amountCents &&
      (!receipt.paidAt ||
        Math.abs(p.receivedAt.getTime() - receipt.paidAt.getTime()) <=
          TIME_WINDOW_MS),
  );
  const free = near.filter((p) => !usedBy.has(p.id));
  if (free.length === 1) return check(free[0], 'AMOUNT_AND_TIME');
  if (free.length > 1)
    return { kind: 'ambiguous', paymentIds: free.map((p) => p.id) };
  if (near.length === 1) return check(near[0], 'AMOUNT_AND_TIME');
  return { kind: 'not_found' };
}
