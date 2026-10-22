import { SubscriptionStatus } from '@prisma/client';
import { isReadOnly } from '../subscriptions/lifecycle';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface PortalSettings {
  onlineBookingEnabled: boolean;
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  cancellationWindowMinutes: number;
}

export interface PortalSubscription {
  status: SubscriptionStatus;
  features: string[];
}

/**
 * El portal acepta reservas si el negocio lo habilitó, su plan incluye el portal
 * y su suscripción no está suspendida ni cancelada.
 */
export function portalOpen(
  settings: PortalSettings,
  subscription: PortalSubscription | null,
): boolean {
  return (
    settings.onlineBookingEnabled &&
    !!subscription &&
    !isReadOnly(subscription.status) &&
    subscription.features.includes('public_portal')
  );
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
