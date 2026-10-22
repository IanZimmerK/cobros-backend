import { BillingCycle } from '@prisma/client';

/** Suma un mes o un año respetando fin de mes (31/01 + 1 mes = 28 o 29/02). */
export function addCycle(date: Date, cycle: BillingCycle): Date {
  const months = cycle === 'YEARLY' ? 12 : 1;
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/**
 * Inicio del período que paga un cobro aprobado: si es la renovación del mismo
 * débito, continúa donde terminó el período anterior (aunque se pague tarde);
 * si no, arranca el día del pago. Nunca devuelve un período ya vencido.
 */
export function periodStartFor(opts: {
  renewal: boolean;
  previousEnd: Date | null;
  paidAt: Date;
  cycle: BillingCycle;
  now?: Date;
}): Date {
  const now = opts.now ?? new Date();
  if (
    opts.renewal &&
    opts.previousEnd &&
    addCycle(opts.previousEnd, opts.cycle) > now
  ) {
    return opts.previousEnd;
  }
  return opts.paidAt;
}
