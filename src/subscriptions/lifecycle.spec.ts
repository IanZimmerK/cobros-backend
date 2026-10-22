import {
  graceEndsAt,
  isReadOnly,
  nextTransition,
  settle,
  SubscriptionSnapshot,
} from './lifecycle';

const GRACE = 7;
const d = (iso: string) => new Date(iso);
const trial: SubscriptionSnapshot = {
  status: 'trialing',
  trialEndsAt: d('2030-01-15T00:00:00Z'),
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
};

describe('ciclo de vida de la suscripción', () => {
  it('sigue en prueba antes de que termine', () => {
    expect(nextTransition(trial, d('2030-01-14T23:59:00Z'), GRACE)).toBeNull();
  });

  it('al terminar la prueba sin pago pasa a mora', () => {
    expect(nextTransition(trial, d('2030-01-15T00:00:00Z'), GRACE)).toEqual({
      status: 'past_due',
      reason: 'trial_ended',
    });
  });

  it('en mora se suspende recién al terminar la gracia', () => {
    const pastDue = { ...trial, status: 'past_due' as const };
    expect(graceEndsAt(pastDue, GRACE)?.toISOString()).toBe(
      '2030-01-22T00:00:00.000Z',
    );
    expect(
      nextTransition(pastDue, d('2030-01-21T23:00:00Z'), GRACE),
    ).toBeNull();
    expect(
      nextTransition(pastDue, d('2030-01-22T00:00:00Z'), GRACE)?.status,
    ).toBe('suspended');
  });

  it('aplica en cadena las transiciones vencidas', () => {
    expect(
      settle(trial, d('2030-03-01T00:00:00Z'), GRACE).map((t) => t.status),
    ).toEqual(['past_due', 'suspended']);
  });

  it('una prueba cancelada termina en canceled sin pasar por mora', () => {
    expect(
      settle(
        { ...trial, cancelAtPeriodEnd: true },
        d('2030-03-01T00:00:00Z'),
        GRACE,
      ),
    ).toEqual([{ status: 'canceled', reason: 'canceled_at_period_end' }]);
  });

  it('una suscripción activa vence al final del período pago', () => {
    const active: SubscriptionSnapshot = {
      ...trial,
      status: 'active',
      currentPeriodEnd: d('2030-02-15T00:00:00Z'),
    };
    expect(nextTransition(active, d('2030-02-01T00:00:00Z'), GRACE)).toBeNull();
    expect(nextTransition(active, d('2030-02-15T00:00:00Z'), GRACE)).toEqual({
      status: 'past_due',
      reason: 'period_ended',
    });
    expect(
      graceEndsAt({ ...active, status: 'past_due' }, GRACE)?.toISOString(),
    ).toBe('2030-02-22T00:00:00.000Z');
  });

  it('suspended y canceled son finales y de solo lectura', () => {
    expect(
      nextTransition(
        { ...trial, status: 'suspended' },
        d('2031-01-01T00:00:00Z'),
        GRACE,
      ),
    ).toBeNull();
    expect(isReadOnly('suspended')).toBe(true);
    expect(isReadOnly('canceled')).toBe(true);
    expect(isReadOnly('past_due')).toBe(false);
  });
});
