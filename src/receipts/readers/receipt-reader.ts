export const RECEIPT_READER = Symbol('RECEIPT_READER');

/** Lo que se lee de un comprobante de transferencia. */
export interface ReceiptExtraction {
  /** false si la imagen no es un comprobante de pago. */
  isReceipt: boolean;
  amountCents: number | null;
  /** Fecha y hora del comprobante, en UTC. */
  paidAt: Date | null;
  payerName: string | null;
  payerTaxId: string | null;
  bankName: string | null;
  /** Código de la transferencia: COELSA, N.° de operación o ID de transacción. */
  operationCode: string | null;
  destinationName: string | null;
  destinationAlias: string | null;
  /** 0 a 1. */
  confidence: number;
  raw?: unknown;
}

export interface ReceiptReader {
  readonly name: string;
  read(file: Buffer, mimeType: string): Promise<ReceiptExtraction>;
}

export const EMPTY_EXTRACTION: ReceiptExtraction = {
  isReceipt: false,
  amountCents: null,
  paidAt: null,
  payerName: null,
  payerTaxId: null,
  bankName: null,
  operationCode: null,
  destinationName: null,
  destinationAlias: null,
  confidence: 0,
};

const str = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;

/**
 * Convierte la respuesta del modelo (JSON) a nuestro formato. Las horas de los
 * comprobantes argentinos son locales (UTC-3).
 */
export function parseExtraction(json: unknown): ReceiptExtraction {
  if (!json || typeof json !== 'object') return { ...EMPTY_EXTRACTION };
  const o = json as Record<string, unknown>;
  const amount =
    typeof o.amount === 'number'
      ? o.amount
      : typeof o.amount === 'string'
        ? Number(o.amount.replace(/[^\d.]/g, ''))
        : NaN;
  let paidAt: Date | null = null;
  const when = str(o.paidAt);
  if (when) {
    const m =
      /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
        when,
      );
    if (m)
      paidAt = new Date(
        `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '12'}:${m[5] ?? '00'}:${m[6] ?? '00'}-03:00`,
      );
    if (paidAt && Number.isNaN(paidAt.getTime())) paidAt = null;
  }
  const confidence =
    typeof o.confidence === 'number'
      ? Math.min(Math.max(o.confidence, 0), 1)
      : 0.5;
  return {
    isReceipt: o.isReceipt !== false,
    amountCents:
      Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null,
    paidAt,
    payerName: str(o.payerName),
    payerTaxId: str(o.payerTaxId)?.replace(/\D/g, '') || null,
    bankName: str(o.bankName),
    operationCode: str(o.operationCode),
    destinationName: str(o.destinationName),
    destinationAlias: str(o.destinationAlias),
    confidence,
    raw: json,
  };
}

/** Saca el primer objeto JSON de un texto (el modelo a veces agrega texto alrededor). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
