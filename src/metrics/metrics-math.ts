import { WeeklyWindow } from '../availability/slots';
import { weekdayOf, zonedToUtc } from '../availability/zoned-time';

/** Fechas locales "YYYY-MM-DD" desde `from` hasta `to` inclusive. */
export function localDates(from: string, to: string): string[] {
  const dates: string[] = [];
  const end = new Date(`${to}T00:00:00Z`);
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d <= end;
    d = new Date(d.getTime() + 86_400_000)
  ) {
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

/** Minutos ofrecidos por las franjas semanales en esas fechas (base de la ocupación). */
export function availableMinutes(
  dates: string[],
  rules: WeeklyWindow[],
): number {
  let total = 0;
  for (const date of dates) {
    const weekday = weekdayOf(date);
    for (const r of rules)
      if (r.weekday === weekday) total += r.endMinute - r.startMinute;
  }
  return total;
}

export const ratio = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;

export interface Span {
  start: Date;
  end: Date;
}

/**
 * Minutos que ofrecen las franjas semanales en esas fechas, descontando los
 * bloqueos (vacaciones, feriados, trámites) que se superponen.
 */
export function offeredMinutes(
  dates: string[],
  rules: WeeklyWindow[],
  blocks: Span[],
  timeZone: string,
): number {
  let total = 0;
  for (const date of dates) {
    const weekday = weekdayOf(date);
    for (const r of rules) {
      if (r.weekday !== weekday) continue;
      const window = {
        start: zonedToUtc(date, r.startMinute, timeZone),
        end: zonedToUtc(date, r.endMinute, timeZone),
      };
      total +=
        (window.end.getTime() -
          window.start.getTime() -
          blockedMs(window, blocks)) /
        60_000;
    }
  }
  return Math.round(total);
}

/** Milisegundos de la ventana cubiertos por bloqueos (fusionando superposiciones). */
function blockedMs(window: Span, blocks: Span[]): number {
  const clipped = blocks
    .map((b) => ({
      start: Math.max(b.start.getTime(), window.start.getTime()),
      end: Math.min(b.end.getTime(), window.end.getTime()),
    }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  let covered = 0;
  let cursor = -Infinity;
  for (const b of clipped) {
    const from = Math.max(b.start, cursor);
    if (b.end > from) covered += b.end - from;
    cursor = Math.max(cursor, b.end);
  }
  return covered;
}
