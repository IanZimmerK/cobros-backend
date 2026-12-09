import { normalizeOperationCode } from './operation-code';

describe('normalizeOperationCode', () => {
  it('quita espacios, guiones y pasa a mayúsculas', () => {
    expect(normalizeOperationCode(' abc-123 456 ')).toBe('ABC123456');
  });

  it('unifica O con 0 e I o l con 1', () => {
    expect(normalizeOperationCode('D0I8O2l9')).toBe('D0180219');
    expect(normalizeOperationCode('DO18021I9')).toBe(
      normalizeOperationCode('d01802119'),
    );
  });

  it('devuelve null si no hay código o es demasiado corto', () => {
    expect(normalizeOperationCode(undefined)).toBeNull();
    expect(normalizeOperationCode('')).toBeNull();
    expect(normalizeOperationCode('12-3')).toBeNull();
  });
});
