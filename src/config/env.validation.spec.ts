import { validateEnv } from './env.validation';

const prod = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://db/turnix',
  JWT_SECRET: 'Zk8w3uQe9pV2xN7rT1yB5mC6dL0hJ4sA',
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  FRONTEND_URL: 'https://turnix.app',
  API_PUBLIC_URL: 'https://api.turnix.app/api',
  BILLING_PROVIDER: 'mercadopago',
  PAYMENTS_PROVIDER: 'mercadopago',
};

describe('validateEnv', () => {
  it('acepta una configuración de producción completa', () => {
    expect(() => validateEnv(prod)).not.toThrow();
  });

  it('en desarrollo solo exige base y secreto', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: 'x', JWT_SECRET: 'dev' }),
    ).not.toThrow();
    expect(() => validateEnv({ DATABASE_URL: 'x' })).toThrow('JWT_SECRET');
  });

  it('en producción rechaza secretos débiles, http y simuladores', () => {
    const run = (patch: Record<string, string>) => () =>
      validateEnv({ ...prod, ...patch });
    expect(run({ JWT_SECRET: 'corto' })).toThrow('al menos 32');
    expect(run({ JWT_SECRET: 'cambiar-en-cada-entorno-cambiar-en' })).toThrow(
      'valor de ejemplo',
    );
    expect(run({ TOKEN_ENCRYPTION_KEY: '' })).toThrow('TOKEN_ENCRYPTION_KEY');
    expect(run({ FRONTEND_URL: 'http://turnix.app' })).toThrow('https');
    expect(run({ PAYMENTS_PROVIDER: 'fake' })).toThrow('simulador');
  });
  it('valida todos los orígenes CORS y el proveedor', () => {
    expect(() =>
      validateEnv({
        ...prod,
        FRONTEND_URL: 'https://turnix.app, https://preview.turnix.app',
      }),
    ).not.toThrow();
    for (const value of [
      'https://turnix.app,http://insecure.test',
      'https://',
      'https://turnix.app/path',
      'https://user:password@turnix.app',
    ]) {
      expect(() => validateEnv({ ...prod, FRONTEND_URL: value })).toThrow(
        'https',
      );
    }
    expect(() => validateEnv({ ...prod, PAYMENTS_PROVIDER: 'typo' })).toThrow(
      'mercadopago',
    );
  });
});

describe('WhatsApp según el modo', () => {
  const base = {
    DATABASE_URL: 'x',
    JWT_SECRET: 'y',
    WHATSAPP_PROVIDER: 'cloud',
  };
  it('plataforma (por defecto) pide el token y el número de Saldix', () => {
    expect(() => validateEnv(base)).toThrow('WHATSAPP_TOKEN');
    expect(() =>
      validateEnv({
        ...base,
        WHATSAPP_TOKEN: 't',
        WHATSAPP_PHONE_NUMBER_ID: '1',
      }),
    ).not.toThrow();
  });
  it('comercio pide los datos de Embedded Signup', () => {
    expect(() => validateEnv({ ...base, WHATSAPP_MODE: 'comercio' })).toThrow(
      'WHATSAPP_CONFIG_ID',
    );
  });
  it('rechaza un modo desconocido', () => {
    expect(() =>
      validateEnv({
        ...base,
        WHATSAPP_MODE: 'otro',
        WHATSAPP_TOKEN: 't',
        WHATSAPP_PHONE_NUMBER_ID: '1',
      }),
    ).toThrow('WHATSAPP_MODE');
  });
});
