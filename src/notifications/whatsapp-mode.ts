import type { ConfigService } from '@nestjs/config';

/**
 * Quién pone el número de WhatsApp:
 * - plataforma (por defecto): un solo número de Saldix para todos los
 *   negocios (WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID). Meta le cobra a Saldix.
 * - comercio: cada negocio vincula su propio número con Embedded Signup. Requiere
 *   que Saldix esté aprobado por Meta como Tech Provider.
 */
export type WhatsAppMode = 'plataforma' | 'comercio';

export const whatsappMode = (c: ConfigService): WhatsAppMode =>
  c.get<string>('WHATSAPP_MODE', 'plataforma') === 'comercio'
    ? 'comercio'
    : 'plataforma';

export const whatsappCloud = (c: ConfigService) =>
  c.get<string>('WHATSAPP_PROVIDER') === 'cloud';
