import { randomBytes } from 'crypto';
import { TokenCipher } from './token-cipher';

const key = randomBytes(32).toString('base64');

describe('TokenCipher', () => {
  it('cifra y descifra', () => {
    const c = new TokenCipher(key);
    const enc = c.encrypt('APP_USR-123-secreto');
    expect(enc).not.toContain('secreto');
    expect(c.decrypt(enc)).toBe('APP_USR-123-secreto');
  });

  it('cada cifrado es distinto (IV aleatorio)', () => {
    const c = new TokenCipher(key);
    expect(c.encrypt('x')).not.toBe(c.encrypt('x'));
  });

  it('detecta alteraciones y claves equivocadas', () => {
    const c = new TokenCipher(key);
    const enc = c.encrypt('token');
    const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'BB' : 'AA');
    expect(() => c.decrypt(tampered)).toThrow();
    expect(() =>
      new TokenCipher(randomBytes(32).toString('base64')).decrypt(enc),
    ).toThrow();
  });

  it('exige una clave de 32 bytes', () => {
    expect(() => new TokenCipher(randomBytes(16).toString('base64'))).toThrow(
      '32 bytes',
    );
  });
});
