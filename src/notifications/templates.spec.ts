import { toWhatsAppNumber } from './templates';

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
