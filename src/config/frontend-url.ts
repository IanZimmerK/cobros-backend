import { ConfigService } from '@nestjs/config';

/** El primer origen es el público; los siguientes solo amplían CORS. */
export function frontendUrl(config: ConfigService) {
  return config
    .get<string>('FRONTEND_URL', 'http://localhost:3000')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
}

/**
 * URL a la que un proveedor de pagos devuelve al usuario. Mercado Pago rechaza
 * direcciones que no sean https (p. ej. http://localhost en desarrollo): en ese
 * caso se pasa por la API pública (GET /return), que redirige al frontend.
 */
export function providerReturnUrl(config: ConfigService, path: string) {
  const frontend = frontendUrl(config);
  const api = config.get<string>('API_PUBLIC_URL', '').replace(/\/+$/, '');
  if (frontend.startsWith('https://') || !api.startsWith('https://'))
    return `${frontend}${path}`;
  return `${api}/return?to=${encodeURIComponent(path)}`;
}
