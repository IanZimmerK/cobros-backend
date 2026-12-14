/**
 * Plantillas de WhatsApp de cobranza (categoría "utilidad" en Meta). El nombre
 * y el texto tienen que coincidir con los aprobados en la cuenta de Meta; las
 * variables {{n}} se reemplazan en orden por `params`. El texto armado queda en
 * el historial de notificaciones del negocio.
 *
 * Para que Meta las acepte como utilidad: sin promociones, sin descuentos y sin
 * llamados a comprar; solo información de una cuenta que el cliente ya tiene.
 */
export const TEMPLATES = {
  recordatorio_vencimiento:
    'Hola {{1}}, te recordamos que {{2}} vence tu saldo con {{3}} por ${{4}}. Podés transferir ese monto exacto al alias {{5}}. Si ya pagaste, ignorá este mensaje.',
  saldo_vencido:
    'Hola {{1}}, tu saldo con {{2}} por ${{3}} venció hace {{4}} días. Podés transferir ese monto exacto al alias {{5}}. Si ya pagaste, ignorá este mensaje.',
  recibo_pago:
    'Hola {{1}}, {{2}} recibió tu pago de ${{3}}. Tu saldo pendiente es ${{4}}. Gracias.',
  aviso_pago_duenio:
    'Entró un pago de {{1}} por ${{2}}. Se imputó a: {{3}}. Podés ver el detalle en el panel.',
  resumen_diario_duenio:
    'Resumen de hoy: vencen {{1}} deudas por ${{2}}. Hay {{3}} deudas vencidas por ${{4}}. Ingresos por revisar: {{5}}. Podés ver el detalle en el panel.',
  alerta_comprobante:
    'Atención: el comprobante que mandó {{1}} por ${{2}} {{3}}. Revisalo en el panel antes de entregar mercadería.',
} as const;

export type TemplateName = keyof typeof TEMPLATES;

export interface Message {
  template: TemplateName;
  params: string[];
  /** Texto final, para el historial. */
  body: string;
}

/** $ 50.000,01 sin el signo (la plantilla ya lo tiene). */
export function money(cents: number) {
  return (cents / 100).toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** 2026-12-15 → 15/12 */
export function shortDate(d: Date) {
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function render(template: TemplateName, params: string[]): Message {
  // Meta no acepta parámetros vacíos ni con saltos de línea o más de 4 espacios seguidos.
  const clean = params.map((p) => p.replace(/\s+/g, ' ').trim() || '-');
  const body = TEMPLATES[template].replace(
    /\{\{(\d+)\}\}/g,
    (_, i: string) => clean[Number(i) - 1] ?? '',
  );
  return { template, params: clean, body };
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export interface ReminderInput {
  customerName: string;
  businessName: string;
  balanceCents: number;
  dueDate: Date;
  /** Días desde el vencimiento: negativo antes, 0 el día, positivo vencida. */
  offsetDays: number;
  alias: string | null;
}

/** Recordatorio antes o el día del vencimiento, o aviso de saldo vencido. */
export function reminderMessage(i: ReminderInput): Message {
  const alias = i.alias ?? 'de siempre';
  if (i.offsetDays > 0)
    return render('saldo_vencido', [
      firstName(i.customerName),
      i.businessName,
      money(i.balanceCents),
      String(i.offsetDays),
      alias,
    ]);
  return render('recordatorio_vencimiento', [
    firstName(i.customerName),
    i.offsetDays === 0 ? 'hoy' : `el ${shortDate(i.dueDate)}`,
    i.businessName,
    money(i.balanceCents),
    alias,
  ]);
}

export function receiptMessage(i: {
  customerName: string;
  businessName: string;
  paidCents: number;
  pendingCents: number;
}): Message {
  return render('recibo_pago', [
    firstName(i.customerName),
    i.businessName,
    money(i.paidCents),
    money(i.pendingCents),
  ]);
}

export function ownerPaymentMessage(i: {
  customerName: string;
  paidCents: number;
  concepts: string[];
}): Message {
  const concepts =
    i.concepts.slice(0, 3).join(', ') +
    (i.concepts.length > 3 ? ` y ${i.concepts.length - 3} más` : '');
  return render('aviso_pago_duenio', [
    i.customerName,
    money(i.paidCents),
    concepts,
  ]);
}

export function ownerDigestMessage(i: {
  dueTodayCount: number;
  dueTodayCents: number;
  overdueCount: number;
  overdueCents: number;
  pendingPayments: number;
}): Message {
  return render('resumen_diario_duenio', [
    String(i.dueTodayCount),
    money(i.dueTodayCents),
    String(i.overdueCount),
    money(i.overdueCents),
    String(i.pendingPayments),
  ]);
}

/** Resumen diario para el dueño, por email (texto plano). */
export function ownerDigestEmail(
  businessName: string,
  i: {
    dueTodayCount: number;
    dueTodayCents: number;
    overdueCount: number;
    overdueCents: number;
    pendingPayments: number;
  },
  panelUrl: string,
) {
  const plural = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  const lines = [
    `Resumen de hoy en ${businessName}:`,
    '',
    `• Vencen hoy: ${plural(i.dueTodayCount, 'deuda', 'deudas')} por $${money(i.dueTodayCents)}.`,
    `• Vencidas: ${plural(i.overdueCount, 'deuda', 'deudas')} por $${money(i.overdueCents)}.`,
    `• Ingresos por revisar: ${i.pendingPayments}.`,
    '',
    `Ver el detalle: ${panelUrl}`,
  ];
  return {
    subject: `Resumen de hoy · ${businessName}`,
    body: lines.join('\n'),
  };
}

export function receiptAlertMessage(i: {
  customerName: string;
  amountCents: number | null;
  problem: 'fake' | 'reused' | 'amount';
}): Message {
  const what = {
    fake: 'no coincide con ningún pago de tu cuenta',
    reused: 'corresponde a un pago que ya se había usado con otro comprobante',
    amount: 'tiene un importe distinto al del pago real',
  }[i.problem];
  return render('alerta_comprobante', [
    i.customerName,
    i.amountCents === null ? '-' : money(i.amountCents),
    what,
  ]);
}
