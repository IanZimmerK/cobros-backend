import { nextPaymentStatus, paymentRequirement } from './payment-rules';

const service = { priceCents: 1000000, depositCents: 300000 };

describe('paymentRequirement', () => {
  const base = {
    mode: 'DEPOSIT' as const,
    connected: true,
    planAllows: true,
    service,
  };

  it('cobra la seña del servicio', () => {
    expect(paymentRequirement(base)).toEqual({
      kind: 'DEPOSIT',
      amountCents: 300000,
    });
  });

  it('cobra el total en modo FULL', () => {
    expect(paymentRequirement({ ...base, mode: 'FULL' })).toEqual({
      kind: 'FULL',
      amountCents: 1000000,
    });
  });

  it('no cobra si está apagado, sin conexión, sin plan o sin seña', () => {
    expect(paymentRequirement({ ...base, mode: 'OFF' })).toBeNull();
    expect(paymentRequirement({ ...base, connected: false })).toBeNull();
    expect(paymentRequirement({ ...base, planAllows: false })).toBeNull();
    expect(
      paymentRequirement({ ...base, service: { ...service, depositCents: 0 } }),
    ).toBeNull();
  });
});

describe('nextPaymentStatus', () => {
  it('aprueba desde pendiente, rechazado o vencido', () => {
    expect(nextPaymentStatus('PENDING', 'approved')).toBe('APPROVED');
    expect(nextPaymentStatus('REJECTED', 'approved')).toBe('APPROVED');
    expect(nextPaymentStatus('EXPIRED', 'approved')).toBe('APPROVED');
  });

  it('un rechazo tardío no deshace una aprobación', () => {
    expect(nextPaymentStatus('APPROVED', 'rejected')).toBeNull();
  });

  it('un duplicado no cambia nada', () => {
    expect(nextPaymentStatus('APPROVED', 'approved')).toBeNull();
  });

  it('la devolución solo aplica a pagos aprobados', () => {
    expect(nextPaymentStatus('APPROVED', 'refunded')).toBe('REFUNDED');
    expect(nextPaymentStatus('PENDING', 'refunded')).toBeNull();
  });
});
