import { availableMinutes, localDates, ratio } from './metrics-math';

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
