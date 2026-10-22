import { SubscriptionStatus } from '@prisma/client';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface PortalSettings {
  onlineBookingEnabled: boolean;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  cancellationWindowMinutes: number;
}

const CLOSED: SubscriptionStatus[] = ['suspended', 'canceled'];

/** El portal acepta reservas si el negocio lo habilitó y su suscripción no está cortada. */
export function portalOpen(
  settings: PortalSettings,
  status: SubscriptionStatus | undefined,
): boolean {
  return settings.onlineBookingEnabled && !!status && !CLOSED.includes(status);
}

/** Rango de inicios de turno que un cliente puede elegir desde el portal. */
export function bookingWindow(settings: PortalSettings, now = new Date()) {
  return {
    notBefore: new Date(now.getTime() + settings.minAdvanceMinutes * MINUTE),
    notAfter: new Date(now.getTime() + settings.maxAdvanceDays * DAY),
  };
}

/** ¿El cliente todavía puede cancelar o reprogramar este turno por su cuenta? */
export function canSelfManage(
  settings: PortalSettings,
  startsAt: Date,
  now = new Date(),
): boolean {
  return (
    startsAt.getTime() - now.getTime() >=
    settings.cancellationWindowMinutes * MINUTE
  );
}
