import { SetMetadata } from '@nestjs/common';

export const ALLOW_READ_ONLY_KEY = 'turnix:allow-read-only';
export const FEATURE_KEY = 'turnix:feature';

/** Permite la escritura aunque la suscripción esté suspendida o cancelada (p. ej. gestionar el plan). */
export const AllowWhenReadOnly = () => SetMetadata(ALLOW_READ_ONLY_KEY, true);

/** Exige que el plan del negocio incluya la función indicada. */
export const RequiresFeature = (feature: PlanFeatureCode) =>
  SetMetadata(FEATURE_KEY, feature);

export type PlanFeatureCode =
  | 'bookings'
  | 'public_portal'
  | 'online_payments'
  | 'reminders'
  | 'cash'
  | 'inventory'
  | 'reports'
  | 'api';
