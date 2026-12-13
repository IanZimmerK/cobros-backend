/** Puntaje de cumplimiento de un cliente (RF-26) y proyección de cobros (RF-27). */

export type ScoreLevel = 'cumplidor' | 'se_atrasa' | 'moroso' | 'nuevo';

export interface PaidDebt {
  dueDate: Date;
  paidAt: Date;
}

export interface OpenDebt {
  id: string;
  customerId: string;
  dueDate: Date;
  balanceCents: number;
}

export interface CustomerScore {
  level: ScoreLevel;
  /** Atraso promedio en días de las deudas pagadas (0 si pagó a tiempo o antes). */
  avgDelayDays: number | null;
  paidCount: number;
  /** Días de atraso de su deuda vencida más vieja. */
  oldestOverdueDays: number;
}

const DAY_MS = 86_400_000;
const days = (ms: number) => Math.round(ms / DAY_MS);

/** Cuántas deudas pagadas hacen falta para dejar de ser "nuevo". */
export const MIN_HISTORY = 2;

export function scoreFor(
  paid: PaidDebt[],
  open: { dueDate: Date }[],
  today: Date,
): CustomerScore {
  const delays = paid.map((d) =>
    Math.max(days(d.paidAt.getTime() - d.dueDate.getTime()), 0),
  );
  const avg = delays.length
    ? delays.reduce((a, b) => a + b, 0) / delays.length
    : null;
  const oldestOverdueDays = Math.max(
    0,
    ...open.map((d) => days(today.getTime() - d.dueDate.getTime())),
  );
  let level: ScoreLevel;
  if (oldestOverdueDays > 30 || (avg !== null && avg > 15)) level = 'moroso';
  else if (delays.length < MIN_HISTORY)
    level = oldestOverdueDays > 7 ? 'se_atrasa' : 'nuevo';
  else if (avg! <= 3 && oldestOverdueDays <= 7) level = 'cumplidor';
  else level = 'se_atrasa';
  return {
    level,
    avgDelayDays: avg === null ? null : Math.round(avg * 10) / 10,
    paidCount: delays.length,
    oldestOverdueDays,
  };
}

/** Probabilidad de cobrar según el puntaje (para ponderar la proyección). */
export const COLLECT_PROBABILITY: Record<ScoreLevel, number> = {
  cumplidor: 0.95,
  se_atrasa: 0.8,
  nuevo: 0.7,
  moroso: 0.4,
};

/** Días que se suman al vencimiento cuando el cliente no tiene historial. */
const DEFAULT_DELAY: Record<ScoreLevel, number> = {
  cumplidor: 0,
  se_atrasa: 7,
  nuevo: 3,
  moroso: 20,
};

export interface Projection {
  horizons: { days: number; cents: number; debts: number }[];
  /** Saldo abierto total, sin ponderar. */
  openCents: number;
}

/**
 * Cuánto se espera cobrar en los próximos 7, 15 y 30 días: cada deuda abierta
 * se espera para su vencimiento más el atraso habitual del cliente (las ya
 * vencidas, a partir de hoy) y se pondera por la probabilidad de su puntaje.
 */
export function project(
  open: OpenDebt[],
  scores: Map<string, CustomerScore>,
  today: Date,
  horizons = [7, 15, 30],
): Projection {
  const buckets = horizons.map((h) => ({ days: h, cents: 0, debts: 0 }));
  for (const d of open) {
    const s = scores.get(d.customerId) ?? scoreFor([], [], today);
    const delay = s.avgDelayDays ?? DEFAULT_DELAY[s.level];
    const expected = Math.max(
      d.dueDate.getTime() + delay * DAY_MS,
      today.getTime(),
    );
    const inDays = days(expected - today.getTime());
    for (const b of buckets)
      if (inDays <= b.days) {
        b.cents += Math.round(d.balanceCents * COLLECT_PROBABILITY[s.level]);
        b.debts++;
      }
  }
  return {
    horizons: buckets,
    openCents: open.reduce((a, d) => a + d.balanceCents, 0),
  };
}
