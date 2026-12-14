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
  /** true: el cupo es el de la prueba gratis (se cuenta desde que empezó). */
  trial: boolean;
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
          createdAt: true,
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
  const sub = business.subscription;
  const trial = sub?.status === 'trialing';
  const used = await prisma.notification.count({
    where: {
      businessId,
      channel: 'WHATSAPP',
      status: 'SENT',
      sentAt: {
        gte: trial ? sub.createdAt : monthStart(business.timezone, now),
      },
    },
  });
  return { used, trial, limit: whatsappMonthlyLimit(sub) };
}

/** Motivo para no mandar, o null si queda cupo. */
export function quotaBlock(q: WhatsAppQuota) {
  if (q.limit === null || q.used < q.limit) return null;
  if (q.limit === 0)
    return 'Tu plan no incluye WhatsApp. Sumalo como adicional o pasá al plan Business.';
  return q.trial
    ? `Usaste los ${q.limit} mensajes de WhatsApp de la prueba gratis. Elegí un plan con WhatsApp para seguir mandando.`
    : `Se alcanzó el tope de ${q.limit} mensajes de WhatsApp de este mes. Se renueva el 1.º del mes que viene.`;
}
