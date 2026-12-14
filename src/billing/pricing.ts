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

/** Mensajes de WhatsApp gratis durante toda la prueba, sea cual sea el plan. */
export const TRIAL_WHATSAPP_LIMIT = 100;

/**
 * ¿El negocio tiene esta función? Durante la prueba gratis tiene todas, así
 * prueba lo que más vende (Mercado Pago, recordatorios, WhatsApp) aunque haya
 * elegido un plan más chico.
 */
export function hasFeature(
  sub: { status: string; plan: { features: string[] } } | null | undefined,
  feature: string,
) {
  return (
    !!sub && (sub.status === 'trialing' || sub.plan.features.includes(feature))
  );
}

/**
 * Tope de WhatsApp del negocio: null = sin tope, 0 = no incluye WhatsApp.
 * En la prueba gratis, TRIAL_WHATSAPP_LIMIT para toda la prueba; después, el
 * tope mensual del plan si tiene WhatsApp (incluido o adicional).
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
  if (!sub) return 0;
  if (sub.status === 'trialing') return TRIAL_WHATSAPP_LIMIT;
  return hasWhatsApp(sub.plan, sub.whatsappAddon)
    ? sub.plan.whatsappMonthlyLimit
    : 0;
}

/** WhatsApp disponible: incluido en el plan o contratado como adicional. */
export const hasWhatsApp = (
  plan: { features: string[]; whatsappAddonPriceCents: number | null },
  whatsappAddon: boolean,
) =>
  plan.features.includes('whatsapp') ||
  (whatsappAddon && plan.whatsappAddonPriceCents != null);
