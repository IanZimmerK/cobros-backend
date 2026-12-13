import {
  cleanName,
  isValidCuit,
  parseAmountCents,
  parseDate,
  parsePhone,
  parseTaxId,
} from './values';

describe('parseAmountCents', () => {
  it.each([
    [12500, 1_250_000],
    [12500.5, 1_250_050],
    ['$ 12.500,00', 1_250_000],
    ['12.500', 1_250_000],
    ['1.250.000,75', 125_000_075],
    ['12500,5', 1_250_050],
    ['12,500.50', 1_250_050],
    ['12500.50', 1_250_050],
    ['-3.500', -350_000],
    ['(3.500,00)', -350_000],
  ])('%p → %p centavos', (input, cents) => {
    expect(parseAmountCents(input)).toBe(cents);
  });

  it.each(['', 'abc', null, undefined, '12,5,0'])(
    '%p no es un importe',
    (v) => {
      expect(parseAmountCents(v)).toBeNull();
    },
  );
});

describe('parseDate', () => {
  it('acepta fechas, textos dd/mm/aaaa y dd/mm/aa, ISO y número de serie de Excel', () => {
    expect(parseDate(new Date(Date.UTC(2026, 11, 5)))).toBe('2026-12-05');
    expect(parseDate('05/12/2026')).toBe('2026-12-05');
    expect(parseDate('5/12/26')).toBe('2026-12-05');
    expect(parseDate('2026-12-05')).toBe('2026-12-05');
    expect(parseDate(46361)).toBe('2026-12-05');
  });

  it('rechaza fechas imposibles o fuera de rango', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('05/12/1990')).toBeNull();
    expect(parseDate('mañana')).toBeNull();
  });
});

describe('parseTaxId', () => {
  it('acepta CUIT con o sin guiones y DNI', () => {
    expect(parseTaxId('20-12345678-6')).toEqual({
      taxId: '20123456786',
      valid: true,
    });
    expect(parseTaxId(20123456786)).toEqual({
      taxId: '20123456786',
      valid: true,
    });
    expect(parseTaxId('30.123.456')).toEqual({
      taxId: '30123456',
      valid: true,
    });
    expect(parseTaxId('')).toEqual({ taxId: null, valid: true });
  });

  it('marca CUIT con dígito verificador incorrecto', () => {
    expect(isValidCuit('20123456786')).toBe(true);
    expect(parseTaxId('20-12345678-5').valid).toBe(false);
  });
});

describe('parsePhone', () => {
  it.each([
    '+54 9 362 490-8573',
    '362-4908573',
    '0362 15 4908573',
    '3624908573',
    '(362) 490 8573',
  ])('%p queda en formato WhatsApp', (input) => {
    expect(parsePhone(input)).toEqual({ phone: '5493624908573', valid: true });
  });

  it('completa la característica del negocio cuando falta', () => {
    expect(parsePhone('154908573', '362')).toEqual({
      phone: '5493624908573',
      valid: true,
    });
    expect(parsePhone('154908573').valid).toBe(false);
  });
});

describe('cleanName', () => {
  it('quita espacios de más y pasa a título lo que vino en mayúsculas', () => {
    expect(cleanName('  ALMACÉN DON JOSÉ ')).toBe('Almacén Don José');
    expect(cleanName('Kiosco  El Pibe')).toBe('Kiosco El Pibe');
    expect(cleanName('YPF')).toBe('YPF');
  });
});
