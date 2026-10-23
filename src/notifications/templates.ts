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

  switch (template) {
    case 'booking_confirmed':
      return {
        subject: `Turno confirmado en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName}${who} quedó confirmado para el ${c.when}.`,
        ]),
        whatsappParams: [
          c.customerFirstName,
          c.serviceName,
          c.when,
          c.businessName,
        ],
      };
    case 'booking_rescheduled':
      return {
        subject: `Cambiamos tu turno en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName}${who} ahora es el ${c.when}.`,
        ]),
        whatsappParams: [
          c.customerFirstName,
          c.serviceName,
          c.when,
          c.businessName,
        ],
      };
    case 'booking_canceled':
      return {
        subject: `Turno cancelado en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Tu turno de ${c.serviceName} del ${c.when} fue cancelado.`,
        ]),
        whatsappParams: [
          c.customerFirstName,
          c.serviceName,
          c.when,
          c.businessName,
        ],
      };
    case 'booking_reminder':
      return {
        subject: `Recordatorio: tu turno en ${c.businessName}`,
        text: body([
          `Hola ${c.customerFirstName}:`,
          '',
          `Te recordamos tu turno de ${c.serviceName}${who} el ${c.when}.`,
        ]),
        whatsappParams: [
          c.customerFirstName,
          c.serviceName,
          c.when,
          c.businessName,
        ],
      };
  }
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
