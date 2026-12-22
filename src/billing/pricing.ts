import type { BillingCycle } from '@prisma/client';

interface PricedPlan {
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  features: string[];
  whatsappAddonPriceCents: number | null;
}

/** El plan no trae WhatsApp pero se puede sumar como adicional. */
export const whatsappIsAddon = (plan: PricedPlan) =>
  !plan.features.includes('whatsapp') && plan.whatsappAddonPriceCents != null;

/** Monto a cobrar por ciclo: precio del plan más el adicional de WhatsApp si corresponde. */
export function chargeAmount(
  plan: PricedPlan,
  cycle: BillingCycle,
  whatsappAddon: boolean,
) {
  const base =
    cycle === 'YEARLY' ? plan.yearlyPriceCents : plan.monthlyPriceCents;
  const addon =
    whatsappAddon && whatsappIsAddon(plan)
      ? plan.whatsappAddonPriceCents! * (cycle === 'YEARLY' ? 12 : 1)
      : 0;
  return base + addon;
}

/** Mensajes de WhatsApp para toda la prueba gratis, si eligió WhatsApp. */
export const TRIAL_WHATSAPP_LIMIT = 100;

/**
 * ¿El plan del negocio tiene esta función? La prueba gratis incluye lo que el
 * negocio eligió al registrarse: un cambio de plan rige desde el primer cobro,
 * así nadie usa funciones de otro plan sin pagarlas.
 */
export function hasFeature(
  sub: { plan: { features: string[] } } | null | undefined,
  feature: string,
) {
  return !!sub && sub.plan.features.includes(feature);
}

/**
 * Tope de WhatsApp del negocio: null = sin tope, 0 = no incluye WhatsApp.
 * Sin WhatsApp en el plan (ni adicional), 0. En la prueba gratis,
 * TRIAL_WHATSAPP_LIMIT para toda la prueba; después, el tope mensual del plan.
 */
export function whatsappMonthlyLimit(
  sub: {
    status: string;
    whatsappAddon: boolean;
    plan: {
      features: string[];
      whatsappAddonPriceCents: number | null;
      whatsappMonthlyLimit: number | null;
    };
  } | null,
): number | null {
  if (!sub || !hasWhatsApp(sub.plan, sub.whatsappAddon)) return 0;
  if (sub.status === 'trialing') return TRIAL_WHATSAPP_LIMIT;
  return sub.plan.whatsappMonthlyLimit;
}

/** WhatsApp disponible: incluido en el plan o contratado como adicional. */
export const hasWhatsApp = (
  plan: { features: string[]; whatsappAddonPriceCents: number | null },
  whatsappAddon: boolean,
) =>
  plan.features.includes('whatsapp') ||
  (whatsappAddon && plan.whatsappAddonPriceCents != null);
