import { render, toWhatsAppNumber } from './templates';

describe('toWhatsAppNumber', () => {
  it.each([
    ['11 5555-0000', '5491155550000'],
    ['011 15 5555-0000', '5491155550000'],
    ['+54 9 11 5555 0000', '5491155550000'],
    ['+54 11 5555 0000', '5491155550000'],
    ['351 15 444 3322', '5493514443322'],
  ])('%s → %s', (input, expected) => {
    expect(toWhatsAppNumber(input)).toBe(expected);
  });

  it('descarta números que no son válidos', () => {
    expect(toWhatsAppNumber('1234')).toBeNull();
    expect(toWhatsAppNumber(null)).toBeNull();
  });
});

describe('render', () => {
  it('arma el recordatorio con el link para gestionar el turno', () => {
    const r = render('booking_reminder', {
      businessName: 'Barbería Demo',
      businessPhone: '11 4444-3333',
      businessAddress: null,
      customerFirstName: 'Juan',
      serviceName: 'Corte',
      withWhom: 'Ana',
      when: 'sábado 24/10 a las 11:00',
      manageUrl: 'https://turnix.app/reserva/abc',
    });
    expect(r.subject).toBe('Recordatorio: tu turno en Barbería Demo');
    expect(r.text).toContain('Corte con Ana el sábado 24/10 a las 11:00');
    expect(r.text).toContain('https://turnix.app/reserva/abc');
    expect(r.text).not.toContain('Dirección');
    expect(r.whatsappParams).toEqual([
      'Juan',
      'Corte',
      'sábado 24/10 a las 11:00',
      'Barbería Demo',
    ]);
  });
});
