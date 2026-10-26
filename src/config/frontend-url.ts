import { ConfigService } from '@nestjs/config';

/** El primer origen es el público; los siguientes solo amplían CORS. */
export function frontendUrl(config: ConfigService) {
  return config
    .get<string>('FRONTEND_URL', 'http://localhost:3000')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
}
