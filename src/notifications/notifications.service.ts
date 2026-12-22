import { BudgetExceeded } from './whatsapp-controls';
import { hasWhatsApp } from '../billing/pricing';
import { toWhatsAppNumber } from './templates';
import { money } from '../reminders/templates';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  quotaBlock,
  whatsappQuota,
  type WhatsAppQuota,
} from './whatsapp-quota';
import {
  EMAIL_SENDER,
  type EmailSender,
  WHATSAPP_SENDER,
  type WhatsAppSender,
} from './senders/senders';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const BATCH = 50;

/**
 * Cola de notificaciones en la base (outbox): cada aviso (recordatorio de
 * vencimiento, recibo, aviso al dueño) se guarda con un dedupeKey único y un
 * worker lo envía con reintentos. Cada envío queda en el historial del negocio.
 * Los avisos de cobranza se encolan desde el módulo de deudas (semana 4).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(WHATSAPP_SENDER) private readonly whatsapp: WhatsAppSender,
  ) {}

  async allowsWhatsApp(businessId: string, template?: string) {
    const sub = await this.prisma.businessSubscription.findUnique({
      where: { businessId },
      include: { plan: true },
    });
    return (
      !!sub &&
      !['suspended', 'canceled'].includes(sub.status) &&
      hasWhatsApp(sub.plan, sub.whatsappAddon) &&
      (!this.whatsapp.ready ||
        (await this.whatsapp.ready(businessId, template)))
    );
  }

  /**
   * Encola un aviso. Si ya existe uno con el mismo dedupeKey no hace nada
   * (así un recordatorio o un recibo nunca sale dos veces).
   */
  async enqueue(data: {
    businessId: string;
    channel: 'EMAIL' | 'WHATSAPP';
    template: string;
    recipient: string | null;
    body: string;
    /** Parámetros de la plantilla de WhatsApp o asunto del email. */
    params?: string[];
    subject?: string;
    dedupeKey: string;
    customerId?: string | null;
    debtId?: string | null;
    paymentId?: string | null;
    scheduledFor?: Date;
  }): Promise<boolean> {
    const { params, ...rest } = data;
    const { count } = await this.prisma.notification.createMany({
      data: [
        {
          ...rest,
          subject: params ? JSON.stringify(params) : data.subject,
          // Sin destinatario queda registrado como no enviado, para que se vea en el historial.
          status: data.recipient ? 'QUEUED' : 'SKIPPED',
          lastError: data.recipient ? null : 'Sin teléfono o email',
        },
      ],
      skipDuplicates: true,
    });
    return !!data.recipient && count > 0;
  }

  /** Corta los recordatorios pendientes de una deuda (se pagó, se anuló o se pausó). */
  cancelPendingForDebt(debtId: string, reason: string) {
    return this.prisma.notification.updateMany({
      where: {
        debtId,
        status: 'QUEUED',
        template: { in: ['recordatorio_vencimiento', 'saldo_vencido'] },
      },
      data: { status: 'SKIPPED', lastError: reason },
    });
  }

  list(businessId: string, status?: NotificationStatus) {
    return this.prisma.notification.findMany({
      where: { businessId, ...(status && { status }) },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async retry(businessId: string, id: string) {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, businessId, status: 'FAILED' },
      data: {
        status: 'QUEUED',
        attempts: 0,
        scheduledFor: new Date(),
        lastError: null,
      },
    });
    if (!count)
      throw new NotFoundException('No hay un envío fallido con ese id');
    return this.prisma.notification.findUniqueOrThrow({ where: { id } });
  }

  /** Worker: toma los envíos vencidos, los reclama (para no duplicar) y los manda. */
  @Cron(CronExpression.EVERY_MINUTE)
  async processQueue(now = new Date()) {
    const due = await this.prisma.notification.findMany({
      where: { status: 'QUEUED', scheduledFor: { lte: now } },
      orderBy: { scheduledFor: 'asc' },
      take: BATCH,
    });
    let sent = 0;
    // Cupo de WhatsApp por negocio, calculado una vez por tanda.
    const quotas = new Map<string, WhatsAppQuota>();
    for (const n of due) {
      const { count } = await this.prisma.notification.updateMany({
        where: { id: n.id, status: 'QUEUED' },
        data: { status: 'SENDING', attempts: { increment: 1 } },
      });
      if (!count) continue; // lo tomó otro worker
      let quota: WhatsAppQuota | undefined;
      try {
        const stale = await this.staleReason(n);
        if (stale) {
          await this.finish(n.id, 'SKIPPED', { lastError: stale });
          continue;
        }
        if (n.channel === 'WHATSAPP') {
          quota = quotas.get(n.businessId);
          if (!quota) {
            quota = await whatsappQuota(this.prisma, n.businessId, now);
            quotas.set(n.businessId, quota);
          }
          const blocked = quotaBlock(quota);
          if (blocked) {
            await this.finish(n.id, 'SKIPPED', { lastError: blocked });
            continue;
          }
        }
        const { messageId } =
          n.channel === 'EMAIL'
            ? await this.email.send({
                to: n.recipient!,
                subject: n.subject ?? '',
                text: n.body,
              })
            : await this.whatsapp.send({
                businessId: n.businessId,
                to: n.recipient!,
                // El nombre de la plantilla aprobada en Meta es el template del aviso.
                template: n.template,
                params: JSON.parse(n.subject ?? '[]') as string[],
              });
        await this.finish(n.id, 'SENT', {
          providerMessageId: messageId,
          sentAt: new Date(),
        });
        if (quota) quota.used++;
        sent++;
      } catch (e) {
        if (e instanceof BudgetExceeded) {
          await this.finish(n.id, 'SKIPPED', { lastError: e.message });
          continue;
        }
        const attempts = n.attempts + 1;
        const message = (e as Error).message.slice(0, 300);
        this.logger.warn(
          `Envío ${n.id} falló (intento ${attempts}): ${message}`,
        );
        await this.finish(
          n.id,
          attempts >= MAX_ATTEMPTS ? 'FAILED' : 'QUEUED',
          {
            lastError: message,
            scheduledFor: new Date(Date.now() + RETRY_DELAY_MS * attempts),
          },
        );
      }
    }
    return sent;
  }

  /** Un recordatorio no sale si la deuda ya se pagó o se anuló, o si el cliente pausó los avisos. */
  private async staleReason(n: {
    businessId: string;
    channel: string;
    recipient: string | null;
    subject: string | null;
    debtId: string | null;
    customerId: string | null;
    template: string;
  }) {
    if (n.channel === 'WHATSAPP') {
      if (!(await this.allowsWhatsApp(n.businessId, n.template)))
        return 'Revisá el plan, el número vinculado y la plantilla aprobada en Meta';
      if (n.customerId) {
        const customer = await this.prisma.customer.findFirst({
          where: { id: n.customerId, businessId: n.businessId },
          select: { phone: true },
        });
        if (!customer || toWhatsAppNumber(customer.phone) !== n.recipient)
          return 'Cambió el destinatario';
      }
    }
    if (
      !n.debtId ||
      !['recordatorio_vencimiento', 'saldo_vencido'].includes(n.template)
    )
      return null;
    const debt = await this.prisma.debt.findUnique({
      where: { id: n.debtId, businessId: n.businessId },
      select: {
        status: true,
        expectedCents: true,
        paidCents: true,
        customer: { select: { remindersPaused: true } },
      },
    });
    if (!debt || debt.status === 'PAID' || debt.status === 'CANCELED')
      return 'La deuda ya no está abierta';
    if (debt.customer.remindersPaused)
      return 'Recordatorios pausados para este cliente';
    const params = JSON.parse(n.subject ?? '[]') as string[];
    if (
      params[n.template === 'saldo_vencido' ? 2 : 3] !==
      money(debt.expectedCents - debt.paidCents)
    )
      return 'El saldo cambió desde que se preparó el aviso';
    return null;
  }

  private finish(
    id: string,
    status: NotificationStatus,
    data: Prisma.NotificationUpdateInput,
  ) {
    return this.prisma.notification.update({
      where: { id },
      data: { status, ...data },
    });
  }
}
