import { whatsappMonthlyLimit } from '../billing/pricing';
import { PrismaService } from '../prisma/prisma.service';

/** Primer instante del mes en curso según la zona horaria del negocio (aprox. a medianoche UTC). */
export function monthStart(timezone: string, now = new Date()) {
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  }).format(now); // "2026-12"
  return new Date(`${ym}-01T00:00:00.000Z`);
}

export interface WhatsAppQuota {
  used: number;
  /** null = sin tope; 0 = el plan no incluye WhatsApp. */
  limit: number | null;
}

/** Mensajes de WhatsApp enviados este mes y el tope que corresponde al plan. */
export async function whatsappQuota(
  prisma: PrismaService,
  businessId: string,
  now = new Date(),
): Promise<WhatsAppQuota> {
  const business = await prisma.business.findUniqueOrThrow({
    where: { id: businessId },
    select: {
      timezone: true,
      subscription: {
        select: {
          status: true,
          whatsappAddon: true,
          plan: {
            select: {
              features: true,
              whatsappAddonPriceCents: true,
              whatsappMonthlyLimit: true,
            },
          },
        },
      },
    },
  });
  const used = await prisma.notification.count({
    where: {
      businessId,
      channel: 'WHATSAPP',
      status: 'SENT',
      sentAt: { gte: monthStart(business.timezone, now) },
    },
  });
  return { used, limit: whatsappMonthlyLimit(business.subscription) };
}

/** Motivo para no mandar, o null si queda cupo. */
export function quotaBlock(q: WhatsAppQuota) {
  if (q.limit === null || q.used < q.limit) return null;
  return q.limit === 0
    ? 'Tu plan no incluye WhatsApp. Sumalo como adicional o pasá al plan Business.'
    : `Se alcanzó el tope de ${q.limit} mensajes de WhatsApp de este mes. Se renueva el 1.º del mes que viene.`;
}
