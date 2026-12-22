import { BadRequestException } from '@nestjs/common';
import { TEMPLATES, type TemplateName } from '../reminders/templates';
import type { PrismaService } from '../prisma/prisma.service';

export const examples: Record<TemplateName, string[]> = {
  recordatorio_vencimiento: [
    'Ana',
    'hoy',
    'Tienda Demo',
    '500,00',
    'tienda.demo',
  ],
  saldo_vencido: ['Ana', 'Tienda Demo', '500,00', '3', 'tienda.demo'],
  recibo_pago: ['Ana', 'Tienda Demo', '500,00', '0,00'],
  aviso_pago_duenio: ['Ana', '500,00', 'Cuota de marzo'],
  resumen_diario_duenio: ['3', '900,00', '2', '600,00', '1'],
  alerta_comprobante: [
    'Ana',
    '500,00',
    'no coincide con ningún pago de tu cuenta',
  ],
};
export type Template = {
  name: string;
  category: string;
  status: string;
  language: string;
  components: { type: string; text?: string }[];
};
export function states(rows: Template[]) {
  return Object.fromEntries(
    Object.entries(TEMPLATES).map(([name, body]) => {
      const r = rows.find((t) => t.name === name && t.language === 'es_AR');
      if (!r) return [name, 'MISSING'];
      if (r.category !== 'UTILITY') return [name, 'EXCLUDED'];
      if (r.status !== 'APPROVED') return [name, r.status];
      return [
        name,
        r.components?.length === 1 &&
        r.components[0].type === 'BODY' &&
        r.components[0].text === body
          ? 'APPROVED'
          : 'MISMATCH',
      ];
    }),
  ) as Record<string, string>;
}
export function payload(name: TemplateName) {
  return {
    name,
    language: 'es_AR',
    category: 'UTILITY',
    components: [
      {
        type: 'BODY',
        text: TEMPLATES[name],
        example: { body_text: [examples[name]] },
      },
    ],
  };
}
export class BudgetExceeded extends BadRequestException {
  constructor() {
    super('El próximo envío supera el límite mensual estimado de WhatsApp.');
  }
}
export function usage(
  b: {
    waMonth: string;
    waCount: number;
    waSpendMillis: number;
    waBudgetCents: number | null;
    timezone: string;
  },
  unit: number,
  now = new Date(),
) {
  const month = now
    .toLocaleDateString('sv-SE', { timeZone: b.timezone })
    .slice(0, 7);
  const current = b.waMonth === month;
  const spent = current ? b.waSpendMillis : 0;
  const limit = b.waBudgetCents === null ? null : b.waBudgetCents * 10;
  return {
    month,
    count: current ? b.waCount : 0,
    spent,
    unit,
    limit,
    blocked: limit !== null && spent + unit > limit,
    warning: limit !== null && spent >= limit * 0.8,
  };
}
// Lock only for the reservation. No network I/O inside the transaction.
export async function reserve(
  db: PrismaService,
  businessId: string,
  unit: number,
) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE`;
    const b = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
    });
    const u = usage(b, unit);
    if (u.blocked) throw new BudgetExceeded();
    await tx.business.update({
      where: { id: businessId },
      data: {
        waMonth: u.month,
        waCount: u.count + 1,
        waSpendMillis: u.spent + unit,
      },
    });
    return u.month;
  });
}
