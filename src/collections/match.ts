/** Reglas puras de imputación, separadas para probarlas sin base. */

export interface OpenDebt {
  id: string;
  customerId: string;
  expectedCents: number;
  paidCents: number;
  dueDate: Date;
}

export const balanceOf = (d: { expectedCents: number; paidCents: number }) =>
  Math.max(d.expectedCents - d.paidCents, 0);

/**
 * Imputación automática por monto exacto: solo si hay UNA deuda abierta cuyo
 * saldo es exactamente el importe pagado. Con dos o más, decide una persona.
 */
export function exactMatch(amountCents: number, debts: OpenDebt[]) {
  const hits = debts.filter((d) => balanceOf(d) === amountCents);
  return hits.length === 1 ? hits[0] : null;
}

export type SuggestionReason =
  | 'same_customer' // el pagador es el cliente de la deuda
  | 'rounded' // el importe es el de la deuda sin los centavos
  | 'customer_total' // el importe cubre varias deudas del mismo cliente
  | 'close_amount'; // importe parecido

export interface Suggestion {
  debtIds: string[];
  customerId: string;
  reason: SuggestionReason;
  /** Diferencia entre lo pagado y el saldo sugerido (positivo: pagó de más). */
  diffCents: number;
}

/**
 * Sugerencias para la bandeja "por revisar", de la más a la menos probable.
 * `payerCustomerIds`: clientes que coinciden con el pagador (CUIT o nombre).
 */
export function suggest(
  amountCents: number,
  debts: OpenDebt[],
  payerCustomerIds: string[] = [],
  limit = 8,
): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (s: Suggestion) => {
    const key = s.debtIds.slice().sort().join(',');
    if (!out.some((o) => o.debtIds.slice().sort().join(',') === key))
      out.push(s);
  };
  const oldestFirst = [...debts].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );

  // 1. Deudas del cliente que pagó (si lo sabemos).
  for (const d of oldestFirst.filter((x) =>
    payerCustomerIds.includes(x.customerId),
  ))
    add({
      debtIds: [d.id],
      customerId: d.customerId,
      reason: 'same_customer',
      diffCents: amountCents - balanceOf(d),
    });

  // 2. Pagó el importe redondeado (sin los centavos del monto único).
  for (const d of oldestFirst) {
    const bal = balanceOf(d);
    if (
      Math.floor(bal / 100) * 100 === amountCents ||
      Math.round(bal / 100) * 100 === amountCents
    )
      add({
        debtIds: [d.id],
        customerId: d.customerId,
        reason: 'rounded',
        diffCents: amountCents - bal,
      });
  }

  // 3. Cubre todas las deudas de un cliente (o las más viejas, en orden).
  const byCustomer = new Map<string, OpenDebt[]>();
  for (const d of oldestFirst)
    byCustomer.set(d.customerId, [...(byCustomer.get(d.customerId) ?? []), d]);
  for (const [customerId, list] of byCustomer) {
    if (list.length < 2) continue;
    let acc = 0;
    const ids: string[] = [];
    for (const d of list) {
      acc += balanceOf(d);
      ids.push(d.id);
      if (Math.abs(acc - amountCents) < 100) {
        add({
          debtIds: [...ids],
          customerId,
          reason: 'customer_total',
          diffCents: amountCents - acc,
        });
        break;
      }
      if (acc > amountCents + 100) break;
    }
  }

  // 4. Importes parecidos (hasta 5 % o $1.000 de diferencia).
  const tolerance = Math.max(100_000, Math.round(amountCents * 0.05));
  oldestFirst
    .map((d) => ({ d, diff: Math.abs(balanceOf(d) - amountCents) }))
    .filter((x) => x.diff <= tolerance)
    .sort((a, b) => a.diff - b.diff)
    .forEach(({ d }) =>
      add({
        debtIds: [d.id],
        customerId: d.customerId,
        reason: 'close_amount',
        diffCents: amountCents - balanceOf(d),
      }),
    );

  return out.slice(0, limit);
}

/** Canales donde un ingreso sin deuda que coincida es probablemente una venta del día, no un cobro. */
export function looksLikeSale(
  operationType: string | null,
  channel: string | null,
) {
  if (operationType === 'account_fund' || operationType === 'money_transfer')
    return false;
  return (
    channel === 'POINT' ||
    channel === 'QR' ||
    operationType === 'regular_payment' ||
    operationType === 'pos_payment'
  );
}
