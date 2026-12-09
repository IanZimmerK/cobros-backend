import { toWhatsAppNumber } from '../../notifications/templates';

/** Minúsculas, sin acentos, sin signos y con espacios simples. */
export function normalizeText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Nombre de cliente para mostrar: sin espacios de más y, si vino todo en mayúsculas, en formato título. */
export function cleanName(value: string) {
  const s = value.replace(/\s+/g, ' ').trim();
  // Siglas sueltas ("YPF") quedan como están.
  if (s !== s.toUpperCase() || !/[A-ZÁÉÍÓÚÑ]/.test(s) || !s.includes(' '))
    return s;
  return s
    .toLowerCase()
    .replace(
      /(^|[\s(."-])([a-záéíóúñü])/g,
      (_, p: string, c: string) => p + c.toUpperCase(),
    );
}

/**
 * Importe a centavos. Acepta números y textos con formato argentino
 * ("$ 12.500,50", "12500,5") o con punto decimal ("12500.50").
 */
export function parseAmountCents(value: unknown): number | null {
  if (typeof value === 'number')
    return Number.isFinite(value) ? Math.round(value * 100) : null;
  if (typeof value !== 'string') return null;
  let s = value.replace(/[$\s]|ARS/gi, '');
  if (!s) return null;
  const negative = /^-|^\(.*\)$|-$/.test(s);
  s = s.replace(/[()-]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // El último separador es el decimal.
    s =
      lastComma > lastDot
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    // En Argentina la coma es el separador decimal: "12500,5".
    s = s.replace(',', '.');
  } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    // "12.500" o "1.250.000": puntos de miles.
    s = s.replace(/\./g, '');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return negative ? -cents : cents;
}

/** Texto de una celda que no es un objeto (número, texto, booleano). */
const scalar = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/** Fecha a YYYY-MM-DD. Acepta Date, número de serie de Excel y textos dd/mm/aaaa, dd/mm/aa o aaaa-mm-dd. */
export function parseDate(value: unknown): string | null {
  let d: Date | null = null;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number' && value > 20000 && value < 80000)
    d = new Date(EXCEL_EPOCH + Math.round(value) * 86_400_000);
  else if (typeof value === 'string') {
    const s = value.trim();
    let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
    if (m) {
      const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      d = utc(year, Number(m[2]), Number(m[1]));
    } else if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) {
      d = utc(Number(m[1]), Number(m[2]), Number(m[3]));
    }
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return d.toISOString().slice(0, 10);
}

function utc(year: number, month: number, day: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  // Rechaza 31/02 y similares.
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d : null;
}

/** CUIT (con dígito verificador válido) o DNI, solo dígitos. */
export function parseTaxId(value: unknown): {
  taxId: string | null;
  valid: boolean;
} {
  if (value === null || value === undefined || value === '')
    return { taxId: null, valid: true };
  const digits = scalar(value).replace(/\D/g, '');
  if (/^\d{7,8}$/.test(digits)) return { taxId: digits, valid: true };
  if (/^\d{11}$/.test(digits))
    return { taxId: digits, valid: isValidCuit(digits) };
  return { taxId: null, valid: false };
}

export function isValidCuit(cuit: string) {
  if (!/^\d{11}$/.test(cuit)) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(cuit[i]), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  if (check === 10) check = 9;
  return check === Number(cuit[10]);
}

/**
 * Teléfono al formato de WhatsApp (549 + área + número). Si el número no
 * trae código de área (p. ej. "15 4392077") se completa con el del negocio.
 */
export function parsePhone(
  value: unknown,
  defaultAreaCode?: string,
): { phone: string | null; valid: boolean } {
  if (value === null || value === undefined || value === '')
    return { phone: null, valid: true };
  const raw = scalar(value);
  const direct = toWhatsAppNumber(raw);
  if (direct) return { phone: direct, valid: true };
  let digits = raw.replace(/\D/g, '');
  if (defaultAreaCode) {
    if (digits.startsWith('15')) digits = digits.slice(2);
    if (digits.length + defaultAreaCode.length === 10) {
      const withArea = toWhatsAppNumber(defaultAreaCode + digits);
      if (withArea) return { phone: withArea, valid: true };
    }
  }
  return { phone: null, valid: false };
}
