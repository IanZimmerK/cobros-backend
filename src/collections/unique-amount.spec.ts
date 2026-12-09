import { candidateRange, pickExpectedCents } from './unique-amount';

describe('pickExpectedCents', () => {
  it('usa el importe tal cual si ya tiene centavos y está libre', () => {
    expect(pickExpectedCents(1_000_037, new Set())).toBe(1_000_037);
  });

  it('a un importe redondo le agrega los centavos libres más chicos', () => {
    expect(pickExpectedCents(1_000_000, new Set())).toBe(1_000_001);
    expect(pickExpectedCents(1_000_000, new Set([1_000_001, 1_000_002]))).toBe(
      1_000_003,
    );
  });

  it('si el importe con centavos está tomado, busca otros centavos del mismo peso', () => {
    expect(pickExpectedCents(1_000_037, new Set([1_000_037]))).toBe(1_000_001);
  });

  it('nunca devuelve un importe redondo', () => {
    const taken = new Set<number>();
    for (let i = 0; i < 150; i++) {
      const v = pickExpectedCents(50_000, taken);
      expect(v % 100).not.toBe(0);
      expect(taken.has(v)).toBe(false);
      taken.add(v);
    }
  });

  it('pasa al peso siguiente cuando se agotan los 99 centavos', () => {
    const taken = new Set(Array.from({ length: 99 }, (_, i) => 50_001 + i));
    expect(pickExpectedCents(50_000, taken)).toBe(50_101);
  });

  it('falla si no queda ningún monto libre en el rango', () => {
    const [from, to] = candidateRange(50_000);
    const taken = new Set(
      Array.from({ length: to - from + 1 }, (_, i) => from + i),
    );
    expect(() => pickExpectedCents(50_000, taken)).toThrow();
  });

  it('rechaza importes no positivos o con fracciones de centavo', () => {
    expect(() => pickExpectedCents(0, new Set())).toThrow(RangeError);
    expect(() => pickExpectedCents(10.5, new Set())).toThrow(RangeError);
  });

  it('el rango candidato cubre todo lo que puede devolver', () => {
    const [from, to] = candidateRange(1_234_567);
    expect(from).toBe(1_234_500);
    expect(to).toBe(1_234_699);
  });
});
