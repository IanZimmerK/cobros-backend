export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Rutas propias del frontend que no pueden usarse como página pública de un negocio. */
export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'ayuda',
  'invitacion',
  'login',
  'panel',
  'precios',
  'registro',
  'reserva',
  'turnix',
  'saldix',
]);
