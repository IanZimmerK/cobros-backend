import { bookingWindow, canSelfManage, portalOpen } from './booking-rules';

const settings = {
  onlineBookingEnabled: true,
  minAdvanceMinutes: 120,
  maxAdvanceDays: 30,
  cancellationWindowMinutes: 1440,
};
const now = new Date('2030-01-10T12:00:00Z');

describe('reglas del portal', () => {
  it('abre solo con la reserva online habilitada y suscripción vigente', () => {
    expect(portalOpen(settings, 'trialing')).toBe(true);
    expect(portalOpen(settings, 'past_due')).toBe(true);
    expect(portalOpen(settings, 'suspended')).toBe(false);
    expect(portalOpen(settings, undefined)).toBe(false);
    expect(
      portalOpen({ ...settings, onlineBookingEnabled: false }, 'active'),
    ).toBe(false);
  });

  it('calcula la ventana de anticipación', () => {
    const w = bookingWindow(settings, now);
    expect(w.notBefore.toISOString()).toBe('2030-01-10T14:00:00.000Z');
    expect(w.notAfter.toISOString()).toBe('2030-02-09T12:00:00.000Z');
  });

  it('permite autogestionar solo fuera de la ventana de cancelación', () => {
    expect(canSelfManage(settings, new Date('2030-01-11T12:00:00Z'), now)).toBe(
      true,
    );
    expect(canSelfManage(settings, new Date('2030-01-11T11:59:00Z'), now)).toBe(
      false,
    );
  });
});
