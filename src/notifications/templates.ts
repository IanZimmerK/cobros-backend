export type NotificationTemplate =
  | 'booking_confirmed'
  | 'booking_rescheduled'
  | 'booking_canceled'
  | 'booking_reminder';

export interface TemplateContext {
  businessName: string;
  businessPhone: string | null;
  businessAddress: string | null;
  customerFirstName: string;
  serviceName: string;
  withWhom: string | null;
  /** Fecha y hora ya formateadas en la zona del negocio. */
  when: string;
  manageUrl: string | null;
}

export interface Rendered {
  subject: string;
  text: string;
  /** Parámetros de la plantilla de WhatsApp (en orden). */
  whatsappParams: string[];
}

/** Textos de las notificaciones al cliente final. */
export function render(
  template: NotificationTemplate,
  c: TemplateContext,
): Rendered {
  const who = c.withWhom ? ` con ${c.withWhom}` : '';
  const footer = [
    c.manageUrl && `Ver, reprogramar o cancelar tu turno: ${c.manageUrl}`,
    c.businessAddress && `Dirección: ${c.businessAddress}`,
    c.businessPhone && `Teléfono: ${c.businessPhone}`,
  ]
    .filter(Boolean)
    .join('\n');
  const body = (lines: string[]) =>
    [...lines, '', footer, '', `— ${c.businessName}`]
      .filter((l) => l !== null)
      .join('\n');

  const whatsappParams = whatsappTemplateParams(c);

  switch (template) {
    case 'booking_confirmed':
      return {
        subject: `Turno confirmado en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName}${who} quedó confirmado para el ${c.when}.`,
        ]),
        whatsappParams,
      };
    case 'booking_rescheduled':
      return {
        subject: `Cambiamos tu turno en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName}${who} ahora es el ${c.when}.`,
        ]),
        whatsappParams,
      };
    case 'booking_canceled':
      return {
        subject: `Turno cancelado en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName} del ${c.when} fue cancelado.`,
        ]),
        whatsappParams,
      };
    case 'booking_reminder':
      return {
        subject: `Recordatorio: tu turno en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Te recordamos tu turno de ${c.serviceName}${who} el ${c.when}.`,
        ]),
        whatsappParams,
      };
  }
}

/**
 * Nombre de la plantilla aprobada en WhatsApp Business para cada aviso. Se puede
 * cambiar con WHATSAPP_TEMPLATE_CONFIRMED / _RESCHEDULED / _CANCELED / _REMINDER.
 */
export const WHATSAPP_TEMPLATES: Record<
  NotificationTemplate,
  { env: string; name: string }
> = {
  booking_confirmed: {
    env: 'WHATSAPP_TEMPLATE_CONFIRMED',
    name: 'turno_confirmado',
  },
  booking_rescheduled: {
    env: 'WHATSAPP_TEMPLATE_RESCHEDULED',
    name: 'turno_reprogramado',
  },
  booking_canceled: {
    env: 'WHATSAPP_TEMPLATE_CANCELED',
    name: 'turno_cancelado',
  },
  booking_reminder: {
    env: 'WHATSAPP_TEMPLATE_REMINDER',
    name: 'turno_recordatorio',
  },
};

/** WhatsApp rechaza parámetros vacíos, con saltos de línea o muchos espacios seguidos. */
const whatsappText = (value: string | null, fallback: string) =>
  (value ?? '').replace(/\s+/g, ' ').trim() || fallback;

/**
 * Parámetros de las plantillas de WhatsApp, iguales para los cuatro avisos:
 * {{1}} nombre · {{2}} servicio · {{3}} negocio · {{4}} cuándo · {{5}} dónde · {{6}} con quién.
 */
export function whatsappTemplateParams(c: TemplateContext): string[] {
  return [
    whatsappText(c.customerFirstName, 'cliente'),
    whatsappText(c.serviceName, 'tu turno'),
    whatsappText(c.businessName, 'el negocio'),
    whatsappText(c.when, 'a confirmar'),
    whatsappText(c.businessAddress, 'Consultá la dirección con el negocio'),
    whatsappText(c.withWhom, 'Nuestro equipo'),
  ];
}

/**
 * Normaliza un teléfono argentino al formato de WhatsApp (549 + área + número).
 * Devuelve null si no parece un celular válido.
 */
export function toWhatsAppNumber(phone: string | null): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('549') && d.length === 13) return d;
  if (d.startsWith('54') && d.length === 12) return `549${d.slice(2)}`;
  if (d.startsWith('0')) d = d.slice(1);
  // Prefijo 15 de celulares locales: 11 15 5555 0000 → 11 5555 0000
  d = d.replace(/^(\d{2,4})15(\d{6,8})$/, '$1$2');
  return d.length === 10 ? `549${d}` : null;
}
