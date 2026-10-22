import { computeSlots, fitsWindows } from './slots';
import { localDateOf, weekdayOf, zonedToUtc } from './zoned-time';

const TZ = 'America/Argentina/Buenos_Aires'; // UTC-3, sin horario de verano
const MONDAY = '2026-10-26';
const at = (iso: string) => new Date(iso);

describe('zonedToUtc', () => {
  it('convierte hora local de Buenos Aires a UTC', () => {
    expect(zonedToUtc(MONDAY, 9 * 60, TZ).toISOString()).toBe(
      '2026-10-26T12:00:00.000Z',
    );
  });

  it('respeta el cambio de horario en Madrid', () => {
    expect(zonedToUtc('2026-07-01', 600, 'Europe/Madrid').toISOString()).toBe(
      '2026-07-01T08:00:00.000Z',
    );
    expect(zonedToUtc('2026-12-01', 600, 'Europe/Madrid').toISOString()).toBe(
      '2026-12-01T09:00:00.000Z',
    );
  });

  it('calcula el día de la semana local', () => {
    expect(weekdayOf(MONDAY)).toBe(1);
  });
});

describe('computeSlots', () => {
  const rules = [{ weekday: 1, startMinute: 9 * 60, endMinute: 12 * 60 }];

  it('genera turnos dentro de la franja', () => {
    const slots = computeSlots({
      date: MONDAY,
      timeZone: TZ,
      durationMinutes: 60,
      rules,
      busy: [],
    });
    expect(slots.map((s) => s.toISOString())).toEqual([
      '2026-10-26T12:00:00.000Z',
      '2026-10-26T13:00:00.000Z',
      '2026-10-26T14:00:00.000Z',
    ]);
  });

  it('no ofrece turnos los días sin franja', () => {
    expect(
      computeSlots({
        date: '2026-10-27',
        timeZone: TZ,
        durationMinutes: 30,
        rules,
        busy: [],
      }),
    ).toEqual([]);
  });

  it('excluye turnos que se superponen con reservas o bloqueos', () => {
    const busy = [
      { start: at('2026-10-26T12:30:00Z'), end: at('2026-10-26T13:15:00Z') },
    ];
    const slots = computeSlots({
      date: MONDAY,
      timeZone: TZ,
      durationMinutes: 30,
      rules,
      busy,
    });
    expect(slots.map((s) => s.toISOString().slice(11, 16))).toEqual([
      '12:00',
      '13:30',
      '14:00',
      '14:30',
    ]);
  });

  it('usa el paso configurado y no corta el último turno', () => {
    const slots = computeSlots({
      date: MONDAY,
      timeZone: TZ,
      durationMinutes: 45,
      stepMinutes: 15,
      rules,
      busy: [],
    });
    expect(slots).toHaveLength(10); // 9:00 … 11:15
    expect(slots.at(-1)!.toISOString()).toBe('2026-10-26T14:15:00.000Z');
  });

  it('omite turnos en el pasado', () => {
    const slots = computeSlots({
      date: MONDAY,
      timeZone: TZ,
      durationMinutes: 60,
      rules,
      busy: [],
      notBefore: at('2026-10-26T13:10:00Z'),
    });
    expect(slots.map((s) => s.toISOString())).toEqual([
      '2026-10-26T14:00:00.000Z',
    ]);
  });

  it('une franjas partidas sin duplicar', () => {
    const split = [
      ...rules,
      { weekday: 1, startMinute: 14 * 60, endMinute: 15 * 60 },
    ];
    expect(
      computeSlots({
        date: MONDAY,
        timeZone: TZ,
        durationMinutes: 60,
        rules: split,
        busy: [],
      }),
    ).toHaveLength(4);
  });
});

describe('fitsWindows', () => {
  const rules = [{ weekday: 1, startMinute: 9 * 60, endMinute: 12 * 60 }];

  it('acepta un turno dentro de la franja y rechaza uno que la excede', () => {
    expect(
      fitsWindows(
        { start: at('2026-10-26T14:00:00Z'), end: at('2026-10-26T15:00:00Z') },
        MONDAY,
        TZ,
        rules,
      ),
    ).toBe(true);
    expect(
      fitsWindows(
        { start: at('2026-10-26T14:30:00Z'), end: at('2026-10-26T15:30:00Z') },
        MONDAY,
        TZ,
        rules,
      ),
    ).toBe(false);
  });
});

describe('localDateOf', () => {
  it('devuelve la fecha local aunque en UTC ya sea el día siguiente', () => {
    expect(localDateOf(at('2026-10-27T02:00:00Z'), TZ)).toBe('2026-10-26');
  });
});
