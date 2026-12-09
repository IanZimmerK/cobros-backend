// Los textos de recordatorios, recibos y avisos al dueño se suman con el módulo
// de cobranza (plantillas de utilidad aprobadas en Meta).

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
