import { SubscriptionStatus } from '@prisma/client';

/**
 * Política de suscripción (Sprint 6). Sin cobros todavía: el pago confirmado
 * que pasa una suscripción a `active` y renueva el período llega en el Sprint 7.
 *
 *   trialing ──fin de prueba──▶ past_due ──fin de gracia──▶ suspended
 *   active   ──fin de período─▶ past_due ──fin de gracia──▶ suspended
 *   trialing/active con cancelAtPeriodEnd ──fin de prueba/período──▶ canceled
 *
 * En `past_due` el negocio opera normalmente (período de gracia) pero ve el aviso.
 * En `suspended` y `canceled` queda en solo lectura: se preservan los datos,
 * se pueden consultar y exportar, pero no crear ni editar.
 */

const DAY = 24 * 60 * 60 * 1000;

export interface SubscriptionSnapshot {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

export interface Transition {
  status: SubscriptionStatus;
  reason:
    'trial_ended' | 'period_ended' | 'grace_ended' | 'canceled_at_period_end';
}

export const READ_ONLY_STATUSES: SubscriptionStatus[] = [
  'suspended',
  'canceled',
];

export function isReadOnly(status: SubscriptionStatus) {
  return READ_ONLY_STATUSES.includes(status);
}

/** Fin del período vigente: el de la prueba o el del período pago. */
export function periodEnd(sub: SubscriptionSnapshot): Date | null {
  return sub.status === 'trialing'
    ? sub.trialEndsAt
    : (sub.currentPeriodEnd ?? sub.trialEndsAt);
}

/** Hasta cuándo dura la gracia de una suscripción en mora. */
export function graceEndsAt(
  sub: SubscriptionSnapshot,
  graceDays: number,
): Date | null {
  const end = sub.currentPeriodEnd ?? sub.trialEndsAt;
  return end && new Date(end.getTime() + graceDays * DAY);
}

/** Próxima transición pendiente a `now`, o null si el estado está al día. */
export function nextTransition(
  sub: SubscriptionSnapshot,
  now: Date,
  graceDays: number,
): Transition | null {
  switch (sub.status) {
    case 'trialing':
    case 'active': {
      const end = periodEnd(sub);
      if (!end || now < end) return null;
      if (sub.cancelAtPeriodEnd)
        return { status: 'canceled', reason: 'canceled_at_period_end' };
      return {
        status: 'past_due',
        reason: sub.status === 'trialing' ? 'trial_ended' : 'period_ended',
      };
    }
    case 'past_due': {
      const graceEnd = graceEndsAt(sub, graceDays);
      return graceEnd && now >= graceEnd
        ? { status: 'suspended', reason: 'grace_ended' }
        : null;
    }
    default:
      return null;
  }
}

/** Aplica todas las transiciones vencidas (p. ej. si pasaron semanas sin actividad). */
export function settle(
  sub: SubscriptionSnapshot,
  now: Date,
  graceDays: number,
): Transition[] {
  const transitions: Transition[] = [];
  let current = sub;
  for (
    let t = nextTransition(current, now, graceDays);
    t;
    t = nextTransition(current, now, graceDays)
  ) {
    transitions.push(t);
    current = { ...current, status: t.status };
  }
  return transitions;
}
