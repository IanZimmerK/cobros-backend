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
    return count > 0;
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
      const stale = await this.staleReason(n);
      if (stale) {
        await this.finish(n.id, 'SKIPPED', { lastError: stale });
        continue;
      }
      let quota: WhatsAppQuota | undefined;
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
      try {
        const { messageId } =
          n.channel === 'EMAIL'
            ? await this.email.send({
                to: n.recipient!,
                subject: n.subject ?? '',
                text: n.body,
              })
            : await this.whatsapp.send({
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
    debtId: string | null;
    customerId: string | null;
    template: string;
  }) {
    if (
      !n.debtId ||
      !['recordatorio_vencimiento', 'saldo_vencido'].includes(n.template)
    )
      return null;
    const debt = await this.prisma.debt.findUnique({
      where: { id: n.debtId },
      select: { status: true, customer: { select: { remindersPaused: true } } },
    });
    if (!debt || debt.status === 'PAID' || debt.status === 'CANCELED')
      return 'La deuda ya no está abierta';
    if (debt.customer.remindersPaused)
      return 'Recordatorios pausados para este cliente';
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
