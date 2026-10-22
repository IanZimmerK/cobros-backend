import { RESERVED_SLUGS, slugify } from './slug';

describe('slugify', () => {
  it('normaliza acentos y espacios', () => {
    expect(slugify('  Peluquería Ñandú & Co ')).toBe('peluqueria-nandu-co');
  });
});

describe('RESERVED_SLUGS', () => {
  it('incluye las rutas del frontend', () => {
    expect(RESERVED_SLUGS.has('panel')).toBe(true);
    expect(RESERVED_SLUGS.has('reserva')).toBe(true);
  });
});
