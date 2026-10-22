import { addCycle, periodStartFor } from './periods';

const d = (iso: string) => new Date(iso);

describe('períodos de facturación', () => {
  it('suma un mes respetando fin de mes', () => {
    expect(addCycle(d('2030-01-31T12:00:00Z'), 'MONTHLY').toISOString()).toBe(
      '2030-02-28T12:00:00.000Z',
    );
    expect(addCycle(d('2032-01-31T12:00:00Z'), 'MONTHLY').toISOString()).toBe(
      '2032-02-29T12:00:00.000Z',
    );
    expect(addCycle(d('2030-05-15T00:00:00Z'), 'YEARLY').toISOString()).toBe(
      '2031-05-15T00:00:00.000Z',
    );
  });

  it('una renovación continúa donde terminó el período anterior', () => {
    expect(
      periodStartFor({
        renewal: true,
        previousEnd: d('2030-03-01T00:00:00Z'),
        paidAt: d('2030-03-03T00:00:00Z'),
        cycle: 'MONTHLY',
        now: d('2030-03-03T00:00:00Z'),
      }).toISOString(),
    ).toBe('2030-03-01T00:00:00.000Z');
  });

  it('un débito nuevo o una deuda muy vieja arrancan el día del pago', () => {
    const paidAt = d('2030-06-10T00:00:00Z');
    expect(
      periodStartFor({
        renewal: false,
        previousEnd: d('2030-06-01T00:00:00Z'),
        paidAt,
        cycle: 'MONTHLY',
        now: paidAt,
      }),
    ).toEqual(paidAt);
    expect(
      periodStartFor({
        renewal: true,
        previousEnd: d('2030-01-01T00:00:00Z'),
        paidAt,
        cycle: 'MONTHLY',
        now: paidAt,
      }),
    ).toEqual(paidAt);
  });
});
