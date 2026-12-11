import { project, scoreFor } from './score';

const today = new Date('2026-12-11T00:00:00Z');
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const paid = (due: string, on: string) => ({ dueDate: d(due), paidAt: d(on) });

describe('scoreFor', () => {
  it('sin historial es nuevo', () => {
    expect(scoreFor([], [], today)).toMatchObject({
      level: 'nuevo',
      avgDelayDays: null,
    });
  });

  it('paga a tiempo: cumplidor', () => {
    const s = scoreFor(
      [paid('2026-11-01', '2026-11-01'), paid('2026-11-15', '2026-11-17')],
      [],
      today,
    );
    expect(s).toMatchObject({
      level: 'cumplidor',
      avgDelayDays: 1,
      paidCount: 2,
    });
  });

  it('se atrasa una o dos semanas: se atrasa', () => {
    const s = scoreFor(
      [paid('2026-11-01', '2026-11-10'), paid('2026-11-15', '2026-11-25')],
      [],
      today,
    );
    expect(s.level).toBe('se_atrasa');
  });

  it('atraso promedio de más de 15 días o una deuda vencida hace más de un mes: moroso', () => {
    expect(
      scoreFor(
        [paid('2026-10-01', '2026-10-25'), paid('2026-11-01', '2026-11-20')],
        [],
        today,
      ).level,
    ).toBe('moroso');
    expect(scoreFor([], [{ dueDate: d('2026-11-01') }], today)).toMatchObject({
      level: 'moroso',
      oldestOverdueDays: 40,
    });
  });

  it('un cumplidor con una deuda vencida hace más de una semana pasa a se atrasa', () => {
    const s = scoreFor(
      [paid('2026-11-01', '2026-11-01'), paid('2026-11-15', '2026-11-15')],
      [{ dueDate: d('2026-12-01') }],
      today,
    );
    expect(s.level).toBe('se_atrasa');
  });
});

describe('project', () => {
  it('pondera por puntaje y ubica cada deuda según el atraso habitual', () => {
    const scores = new Map([
      [
        'c1',
        scoreFor(
          [paid('2026-11-01', '2026-11-01'), paid('2026-11-15', '2026-11-15')],
          [],
          today,
        ),
      ], // cumplidor, 0 días
      [
        'c2',
        scoreFor(
          [paid('2026-11-01', '2026-11-11'), paid('2026-11-15', '2026-11-25')],
          [],
          today,
        ),
      ], // se atrasa, 10 días
    ]);
    const p = project(
      [
        {
          id: 'a',
          customerId: 'c1',
          dueDate: d('2026-12-15'),
          balanceCents: 100_000,
        }, // en 4 días
        {
          id: 'b',
          customerId: 'c2',
          dueDate: d('2026-12-15'),
          balanceCents: 100_000,
        }, // en 14 días
        {
          id: 'c',
          customerId: 'c2',
          dueDate: d('2026-11-20'),
          balanceCents: 50_000,
        }, // vencida: desde hoy
      ],
      scores,
      today,
    );
    expect(p.openCents).toBe(250_000);
    expect(p.horizons).toEqual([
      { days: 7, cents: 95_000 + 40_000, debts: 2 },
      { days: 15, cents: 95_000 + 80_000 + 40_000, debts: 3 },
      { days: 30, cents: 95_000 + 80_000 + 40_000, debts: 3 },
    ]);
  });
});
