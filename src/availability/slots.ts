import { weekdayOf, zonedToUtc } from './zoned-time';

export interface WeeklyWindow {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface Interval {
  start: Date;
  end: Date;
}

export interface SlotQuery {
  /** Fecha local del negocio, "YYYY-MM-DD". */
  date: string;
  timeZone: string;
  durationMinutes: number;
  /** Cada cuántos minutos se ofrece un inicio. Por defecto, la duración. */
  stepMinutes?: number;
  rules: WeeklyWindow[];
  /** Reservas activas y bloqueos que ocupan al profesional o recurso. */
  busy: Interval[];
  /** No se ofrecen turnos que empiecen antes de este instante. */
  notBefore?: Date;
}

const MINUTE = 60_000;

export const overlaps = (a: Interval, b: Interval) =>
  a.start < b.end && b.start < a.end;

/** Calcula los inicios de turno libres para un día. Función pura. */
export function computeSlots(q: SlotQuery): Date[] {
  const step = q.stepMinutes ?? q.durationMinutes;
  const weekday = weekdayOf(q.date);
  const windows = q.rules
    .filter((r) => r.weekday === weekday && r.endMinute > r.startMinute)
    .sort((a, b) => a.startMinute - b.startMinute);

  const slots = new Map<number, Date>();
  for (const w of windows) {
    for (
      let m = w.startMinute;
      m + q.durationMinutes <= w.endMinute;
      m += step
    ) {
      const start = zonedToUtc(q.date, m, q.timeZone);
      const slot = {
        start,
        end: new Date(start.getTime() + q.durationMinutes * MINUTE),
      };
      if (q.notBefore && start < q.notBefore) continue;
      if (q.busy.some((b) => overlaps(slot, b))) continue;
      slots.set(start.getTime(), start);
    }
  }
  return [...slots.values()].sort((a, b) => a.getTime() - b.getTime());
}

/** ¿El intervalo cae completo dentro de alguna franja semanal del día local? */
export function fitsWindows(
  interval: Interval,
  date: string,
  timeZone: string,
  rules: WeeklyWindow[],
): boolean {
  const weekday = weekdayOf(date);
  return rules.some(
    (r) =>
      r.weekday === weekday &&
      zonedToUtc(date, r.startMinute, timeZone) <= interval.start &&
      interval.end <= zonedToUtc(date, r.endMinute, timeZone),
  );
}
