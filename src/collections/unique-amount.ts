/**
 * Monto único por deuda (RF-08). A cada deuda abierta se le pide un importe que
 * ninguna otra deuda abierta del negocio pide, jugando solo con los centavos.
 * Así un pago por ese monto exacto se imputa sin intervención.
 *
 * - Si el importe ya tiene centavos y está libre, se usa tal cual.
 * - Si no, se prueban los centavos 01 a 99 del mismo peso (nunca ,00: la gente
 *   redondea, y un pago redondo no identifica a nadie). Se elige el más chico libre.
 * - Si los 99 están tomados, se sigue con el peso siguiente.
 *
 * La diferencia con el importe original es siempre menor a $2.
 */
export const UNIQUE_AMOUNT_MAX_PESOS_UP = 1;

export function pickExpectedCents(
  amountCents: number,
  taken: ReadonlySet<number>,
): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
    throw new RangeError('El importe debe ser un entero positivo de centavos');
  if (amountCents % 100 !== 0 && !taken.has(amountCents)) return amountCents;
  const pesos = Math.floor(amountCents / 100);
  for (let up = 0; up <= UNIQUE_AMOUNT_MAX_PESOS_UP; up++) {
    for (let cents = 1; cents <= 99; cents++) {
      const candidate = (pesos + up) * 100 + cents;
      if (!taken.has(candidate)) return candidate;
    }
  }
  throw new Error('No quedan montos únicos libres para este importe');
}

/** Rango de importes que pickExpectedCents puede devolver: para consultar solo esos. */
export function candidateRange(amountCents: number): [number, number] {
  const pesos = Math.floor(amountCents / 100);
  return [pesos * 100, (pesos + UNIQUE_AMOUNT_MAX_PESOS_UP + 1) * 100 - 1];
}
