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

/** Mensajes de WhatsApp por mes durante la prueba gratis, si el plan no lo incluye. */
export const TRIAL_WHATSAPP_LIMIT = 50;

/**
 * Tope mensual de WhatsApp del negocio: null = sin tope, 0 = no incluye WhatsApp.
 * Con WhatsApp (en el plan o como adicional) rige el tope del plan; sin él, solo
 * se permite un cupo chico mientras dura la prueba gratis.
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
  if (hasWhatsApp(sub.plan, sub.whatsappAddon))
    return sub.plan.whatsappMonthlyLimit;
  return sub.status === 'trialing' ? TRIAL_WHATSAPP_LIMIT : 0;
}

/** WhatsApp disponible: incluido en el plan o contratado como adicional. */
export const hasWhatsApp = (
  plan: { features: string[]; whatsappAddonPriceCents: number | null },
  whatsappAddon: boolean,
) =>
  plan.features.includes('whatsapp') ||
  (whatsappAddon && plan.whatsappAddonPriceCents != null);
