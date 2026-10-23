import {
  availableMinutes,
  localDates,
  offeredMinutes,
  ratio,
} from './metrics-math';

describe('métricas', () => {
  it('lista las fechas del rango', () => {
    expect(localDates('2030-02-27', '2030-03-02')).toEqual([
      '2030-02-27',
      '2030-02-28',
      '2030-03-01',
      '2030-03-02',
    ]);
  });

  it('suma los minutos disponibles según el día de la semana', () => {
    // 2030-03-04 es lunes; 2030-03-05 martes
    const rules = [
      { weekday: 1, startMinute: 540, endMinute: 720 }, // lunes 9-12
      { weekday: 1, startMinute: 840, endMinute: 1080 }, // lunes 14-18
      { weekday: 2, startMinute: 600, endMinute: 660 }, // martes 10-11
    ];
    expect(
      availableMinutes(['2030-03-04', '2030-03-05', '2030-03-06'], rules),
    ).toBe(180 + 240 + 60);
  });

  it('calcula porcentajes con un decimal y sin dividir por cero', () => {
    expect(ratio(1, 3)).toBe(33.3);
    expect(ratio(5, 0)).toBe(0);
  });
});

describe('offeredMinutes', () => {
  const TZ = 'America/Argentina/Buenos_Aires';
  const monday = [{ weekday: 1, startMinute: 540, endMinute: 1080 }]; // 9 a 18 = 540 min
  const at = (iso: string) => new Date(iso);

  it('sin bloqueos es igual a las franjas', () => {
    expect(offeredMinutes(['2030-03-04'], monday, [], TZ)).toBe(540);
  });

  it('descuenta bloqueos superpuestos sin contarlos dos veces', () => {
    // 10:00-12:00 y 11:00-13:00 hora local (UTC-3) → 3 h bloqueadas
    const blocks = [
      { start: at('2030-03-04T13:00:00Z'), end: at('2030-03-04T15:00:00Z') },
      { start: at('2030-03-04T14:00:00Z'), end: at('2030-03-04T16:00:00Z') },
    ];
    expect(offeredMinutes(['2030-03-04'], monday, blocks, TZ)).toBe(540 - 180);
  });

  it('un feriado que cubre todo el día deja 0', () => {
    const holiday = [
      { start: at('2030-03-04T03:00:00Z'), end: at('2030-03-05T03:00:00Z') },
    ];
    expect(offeredMinutes(['2030-03-04'], monday, holiday, TZ)).toBe(0);
  });
});
