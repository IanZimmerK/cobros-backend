import {
  cleanName,
  normalizeText,
  parseAmountCents,
  parseDate,
  parsePhone,
  parseTaxId,
} from './values';

export type ImportField =
  | 'name'
  | 'contact'
  | 'taxId'
  | 'phone'
  | 'concept'
  | 'externalRef'
  | 'issuedAt'
  | 'dueDate'
  | 'amount'
  | 'status'
  | 'notes';

/** Encabezados que reconocemos para cada dato (ya normalizados). */
const SYNONYMS: Record<ImportField, string[]> = {
  name: [
    'cliente',
    'razon social',
    'nombre',
    'comercio',
    'negocio',
    'nombre cliente',
  ],
  contact: ['titular', 'contacto', 'responsable', 'dueno'],
  taxId: [
    'cuit',
    'cuit dni',
    'dni',
    'cuil',
    'documento',
    'cuit cuil',
    'nro documento',
  ],
  phone: [
    'whatsapp',
    'telefono',
    'tel',
    'celular',
    'cel',
    'movil',
    'wsp',
    'wpp',
  ],
  concept: ['concepto', 'detalle', 'descripcion', 'producto', 'productos'],
  externalRef: [
    'comprobante',
    'factura',
    'nro factura',
    'n factura',
    'numero',
    'nro',
    'remito',
    'nro comprobante',
  ],
  issuedAt: [
    'fecha',
    'emision',
    'fecha emision',
    'fecha de emision',
    'fecha factura',
  ],
  dueDate: [
    'vencimiento',
    'vence',
    'vto',
    'fecha vencimiento',
    'fecha de vencimiento',
  ],
  amount: [
    'importe',
    'monto',
    'saldo',
    'deuda',
    'total',
    'importe total',
    'saldo pendiente',
    'debe',
  ],
  status: ['estado', 'situacion'],
  notes: [
    'obs',
    'observaciones',
    'observacion',
    'nota',
    'notas',
    'comentarios',
  ],
};

function fieldFor(header: unknown): ImportField | null {
  if (typeof header !== 'string') return null;
  const h = normalizeText(header);
  if (!h) return null;
  for (const [field, names] of Object.entries(SYNONYMS) as [
    ImportField,
    string[],
  ][])
    if (names.includes(h)) return field;
  return null;
}

export type RowStatus = 'ok' | 'warning' | 'error' | 'skipped';

export interface ParsedRow {
  /** Número de fila en la planilla (como la ve el usuario). */
  line: number;
  customerName: string | null;
  contactName: string | null;
  taxId: string | null;
  phone: string | null;
  concept: string;
  externalRef: string | null;
  issuedAt: string | null;
  dueDate: string | null;
  amountCents: number | null;
  notes: string | null;
  status: RowStatus;
  issues: string[];
}

export interface ParseResult {
  headerLine: number;
  /** Qué encabezado de la planilla se usó para cada dato. */
  columns: Partial<Record<ImportField, string>>;
  rows: ParsedRow[];
  summary: {
    rows: number;
    ok: number;
    warnings: number;
    errors: number;
    skipped: number;
    customers: number;
    amountCents: number;
  };
}

export interface ParseOptions {
  /** Característica del negocio para teléfonos sin código de área (p. ej. "362"). */
  defaultAreaCode?: string;
}

const MAX_HEADER_SCAN = 20;

/** Busca la fila de encabezados: la que más datos reconoce, con cliente e importe. */
export function detectHeader(rows: unknown[][]) {
  let best: { index: number; map: Map<number, ImportField> } | null = null;
  for (let i = 0; i < Math.min(rows.length, MAX_HEADER_SCAN); i++) {
    const map = new Map<number, ImportField>();
    const seen = new Set<ImportField>();
    (rows[i] ?? []).forEach((cell, col) => {
      const field = fieldFor(cell);
      if (field && !seen.has(field)) {
        map.set(col, field);
        seen.add(field);
      }
    });
    if (!seen.has('name') || !seen.has('amount') || seen.size < 3) continue;
    if (!best || map.size > best.map.size) best = { index: i, map };
  }
  return best;
}

const isEmpty = (v: unknown) =>
  v === null || v === undefined || (typeof v === 'string' && !v.trim());

const text = (v: unknown) =>
  isEmpty(v)
    ? null
    : String(v instanceof Date ? v.toISOString().slice(0, 10) : v).trim();

export function parseRows(
  rows: unknown[][],
  options: ParseOptions = {},
): ParseResult | null {
  const header = detectHeader(rows);
  if (!header) return null;
  const columns: Partial<Record<ImportField, string>> = {};
  const colOf: Partial<Record<ImportField, number>> = {};
  for (const [col, field] of header.map) {
    columns[field] = String(rows[header.index][col]).trim();
    colOf[field] = col;
  }
  const get = (row: unknown[], field: ImportField) =>
    colOf[field] === undefined ? undefined : row[colOf[field]];

  const parsed: ParsedRow[] = [];
  const seen = new Set<string>();
  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (row.every(isEmpty)) continue;
    const issues: string[] = [];
    let status = 'ok' as RowStatus;
    const warn = (m: string) => {
      issues.push(m);
      if (status === 'ok') status = 'warning';
    };
    const fail = (m: string) => {
      issues.push(m);
      if (status !== 'skipped') status = 'error';
    };
    const skip = (m: string) => {
      issues.push(m);
      status = 'skipped';
    };

    const rawName = text(get(row, 'name'));
    const customerName = rawName ? cleanName(rawName) : null;
    const amountCents = parseAmountCents(get(row, 'amount'));

    // Fila de total o subtotal al pie.
    if (
      !customerName &&
      row.some(
        (c) => typeof c === 'string' && /^(sub)?total/.test(normalizeText(c)),
      )
    ) {
      continue;
    }

    const { taxId, valid: taxOk } = parseTaxId(get(row, 'taxId'));
    if (!taxOk) warn('CUIT o DNI inválido: no se guarda');
    const { phone, valid: phoneOk } = parsePhone(
      get(row, 'phone'),
      options.defaultAreaCode,
    );
    if (!phoneOk)
      warn(
        'Teléfono sin característica o inválido: no se le van a poder mandar recordatorios',
      );

    const issuedRaw = get(row, 'issuedAt');
    const issuedAt = parseDate(issuedRaw);
    if (!issuedAt && !isEmpty(issuedRaw)) fail('Fecha inválida');
    else if (!issuedAt && colOf.issuedAt !== undefined)
      warn('Sin fecha: se usa la de hoy');

    const dueRaw = get(row, 'dueDate');
    const dueDate = parseDate(dueRaw);
    if (!dueDate && !isEmpty(dueRaw)) fail('Vencimiento inválido');
    else if (!dueDate && colOf.dueDate !== undefined)
      warn('Sin vencimiento: se calcula con el plazo del cliente');
    if (issuedAt && dueDate && dueDate < issuedAt)
      fail('El vencimiento es anterior a la fecha');

    if (!customerName) fail('Falta el cliente');
    if (amountCents === null) fail('Importe inválido');

    const statusText = normalizeText(text(get(row, 'status')) ?? '');
    if (/pagad|cancelad|anulad|cobrad|saldad/.test(statusText))
      skip('Figura como pagada: no se importa');
    else if (amountCents !== null && amountCents <= 0)
      skip('Importe negativo o cero (nota de crédito o pago): no se importa');
    else if (/parcial/.test(statusText))
      warn('Figura con pago parcial: revisá que el importe sea el saldo');

    const externalRef = text(get(row, 'externalRef'));
    const conceptText = text(get(row, 'concept'));
    const concept = (
      conceptText ??
      externalRef ??
      'Saldo de cuenta corriente'
    ).slice(0, 200);

    if (status !== 'skipped' && customerName && amountCents !== null) {
      const key = [
        normalizeText(customerName),
        externalRef ?? concept,
        amountCents,
        issuedAt,
      ].join('|');
      if (seen.has(key)) skip('Repetida en la planilla');
      seen.add(key);
    }

    parsed.push({
      line: i + 1,
      customerName,
      contactName: text(get(row, 'contact')),
      taxId,
      phone,
      concept,
      externalRef: externalRef?.slice(0, 100) ?? null,
      issuedAt,
      dueDate,
      amountCents,
      notes: text(get(row, 'notes')),
      status,
      issues,
    });
  }

  const importable = parsed.filter(
    (r) => r.status === 'ok' || r.status === 'warning',
  );
  return {
    headerLine: header.index + 1,
    columns,
    rows: parsed,
    summary: {
      rows: parsed.length,
      ok: parsed.filter((r) => r.status === 'ok').length,
      warnings: parsed.filter((r) => r.status === 'warning').length,
      errors: parsed.filter((r) => r.status === 'error').length,
      skipped: parsed.filter((r) => r.status === 'skipped').length,
      customers: new Set(importable.map((r) => normalizeText(r.customerName!)))
        .size,
      amountCents: importable.reduce((acc, r) => acc + r.amountCents!, 0),
    },
  };
}
