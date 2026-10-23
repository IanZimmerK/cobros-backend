/**
 * Validación del entorno al arrancar. En producción la API no levanta con una
 * configuración insegura; en desarrollo solo exige lo indispensable.
 */
export function validateEnv(
  env: Record<string, unknown>,
): Record<string, unknown> {
  const get = (k: string) => (typeof env[k] === 'string' ? env[k] : '');
  const errors: string[] = [];
  const production = get('NODE_ENV') === 'production';

  if (!get('DATABASE_URL')) errors.push('Falta DATABASE_URL');
  if (!get('JWT_SECRET')) errors.push('Falta JWT_SECRET');

  if (production) {
    if (get('JWT_SECRET').length < 32)
      errors.push('JWT_SECRET debe tener al menos 32 caracteres');
    if (/cambiar|change|secret|1234/i.test(get('JWT_SECRET')))
      errors.push('JWT_SECRET parece un valor de ejemplo');
    const key = get('TOKEN_ENCRYPTION_KEY');
    if (!key || Buffer.from(key, 'base64').length !== 32) {
      errors.push(
        'TOKEN_ENCRYPTION_KEY debe ser 32 bytes en base64 (openssl rand -base64 32)',
      );
    }
    for (const k of ['FRONTEND_URL', 'API_PUBLIC_URL']) {
      if (!get(k).startsWith('https://'))
        errors.push(`${k} debe usar https en producción`);
    }
    for (const k of ['BILLING_PROVIDER', 'PAYMENTS_PROVIDER']) {
      if ((get(k) || 'fake') === 'fake')
        errors.push(`${k} no puede ser el simulador en producción`);
    }
  }

  if (errors.length) {
    throw new Error(`Configuración inválida:\n- ${errors.join('\n- ')}`);
  }
  return env;
}
