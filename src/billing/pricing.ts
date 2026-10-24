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

/** WhatsApp disponible: incluido en el plan o contratado como adicional. */
export const hasWhatsApp = (
  plan: { features: string[]; whatsappAddonPriceCents: number | null },
  whatsappAddon: boolean,
) =>
  plan.features.includes('whatsapp') ||
  (whatsappAddon && plan.whatsappAddonPriceCents != null);
