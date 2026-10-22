/** Utilidades de zona horaria sin dependencias, basadas en Intl. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Diferencia en ms entre la hora local de `timeZone` y UTC en el instante dado. */
function offsetMs(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Fecha local "YYYY-MM-DD" + minutos desde las 00:00 en `timeZone` → instante UTC. */
export function zonedToUtc(
  date: string,
  minute: number,
  timeZone: string,
): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minute);
  const first = guess - offsetMs(new Date(guess), timeZone);
  // Segunda pasada para cubrir cambios de horario (DST).
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

/** Día de la semana (0 = domingo) de una fecha local "YYYY-MM-DD". */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Fecha local "YYYY-MM-DD" de un instante en `timeZone`. */
export function localDateOf(instant: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}
