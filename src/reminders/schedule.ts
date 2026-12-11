const DAY_MS = 86_400_000;

/** Días entre el vencimiento y hoy (ambos a medianoche UTC): negativo si todavía no venció. */
export function daysFromDue(dueDate: Date, today: Date) {
  return Math.round((today.getTime() - dueDate.getTime()) / DAY_MS);
}

/** ¿Toca recordatorio hoy para esta deuda? Devuelve el desfase o null. */
export function reminderOffsetToday(
  dueDate: Date,
  today: Date,
  offsets: number[],
) {
  const d = daysFromDue(dueDate, today);
  return offsets.includes(d) ? d : null;
}

/** Hora local (0-23) del negocio. */
export function localHour(timezone: string, now = new Date()) {
  return Number(
    now.toLocaleString('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hourCycle: 'h23',
    }),
  );
}

/** Los recordatorios a clientes salen solo en horario comercial. */
export const SEND_FROM_HOUR = 10;
export const SEND_UNTIL_HOUR = 20;
/** El resumen al dueño, a primera hora. */
export const DIGEST_FROM_HOUR = 8;
