/**
 * Normaliza el código de una transferencia (COELSA o N.° de operación de
 * Mercado Pago) para compararlo entre el comprobante y el pago real.
 * La lectura de una foto confunde O con 0 e I/l con 1: se unifican.
 */
export function normalizeOperationCode(code: string | null | undefined) {
  if (!code) return null;
  const normalized = code
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return normalized.length >= 6 ? normalized : null;
}
