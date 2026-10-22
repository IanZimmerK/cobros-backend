import { slugify } from './slug';

describe('slugify', () => {
  it('normaliza acentos y espacios', () => {
    expect(slugify('  Peluquería Ñandú & Co ')).toBe('peluqueria-nandu-co');
  });
});
