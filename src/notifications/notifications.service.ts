import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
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
    for (const n of due) {
      const { count } = await this.prisma.notification.updateMany({
        where: { id: n.id, status: 'QUEUED' },
        data: { status: 'SENDING', attempts: { increment: 1 } },
      });
      if (!count) continue; // lo tomó otro worker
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
