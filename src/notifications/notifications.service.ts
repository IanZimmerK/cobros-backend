import { frontendUrl } from '../config/frontend-url';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hasWhatsApp } from '../billing/pricing';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  NotificationChannel,
  NotificationStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  EMAIL_SENDER,
  type EmailSender,
  WHATSAPP_SENDER,
  type WhatsAppSender,
} from './senders/senders';
import {
  NotificationTemplate,
  render,
  toWhatsAppNumber,
  WHATSAPP_TEMPLATES,
} from './templates';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const BATCH = 50;

const bookingInclude = {
  business: {
    select: {
      name: true,
      phone: true,
      address: true,
      timezone: true,
      emailNotificationsEnabled: true,
      remindersEnabled: true,
      reminderHoursBefore: true,
      subscription: {
        select: {
          whatsappAddon: true,
          plan: { select: { features: true, whatsappAddonPriceCents: true } },
        },
      },
    },
  },
  branch: { select: { address: true } },
  customer: { select: { firstName: true, email: true, phone: true } },
  service: { select: { name: true } },
  staff: { select: { displayName: true } },
  resource: { select: { name: true } },
} satisfies Prisma.BookingInclude;

type BookingForNotification = Prisma.BookingGetPayload<{
  include: typeof bookingInclude;
}>;

/**
 * Cola de notificaciones en la base (outbox): se encola al confirmar,
 * reprogramar o cancelar un turno y un worker la envía con reintentos.
 * Cada envío queda en el historial del negocio.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(WHATSAPP_SENDER) private readonly whatsapp: WhatsAppSender,
  ) {}

  /** Turno confirmado (desde el panel, el portal o al acreditarse la seña): aviso + recordatorio. */
  bookingConfirmed(bookingId: string) {
    return this.safely(async () => {
      const b = await this.load(bookingId);
      await this.enqueue(b, 'booking_confirmed', 'once');
      await this.enqueueReminder(b);
    });
  }

  bookingRescheduled(bookingId: string) {
    return this.safely(async () => {
      const b = await this.load(bookingId);
      await this.enqueue(b, 'booking_rescheduled', b.startsAt.toISOString());
      await this.enqueueReminder(b);
    });
  }

  bookingCanceled(bookingId: string) {
    return this.safely(async () => {
      const b = await this.load(bookingId);
      await this.enqueue(b, 'booking_canceled', 'once');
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
    for (const n of due) {
      const { count } = await this.prisma.notification.updateMany({
        where: { id: n.id, status: 'QUEUED' },
        data: { status: 'SENDING', attempts: { increment: 1 } },
      });
      if (!count) continue; // lo tomó otro worker
      try {
        if (
          n.template === 'booking_reminder' &&
          !(await this.reminderStillValid(n.bookingId, n.dedupeKey))
        ) {
          await this.finish(n.id, 'SKIPPED', {
            lastError: 'El turno se canceló o cambió de horario',
          });
          continue;
        }
        const { messageId } =
          n.channel === 'EMAIL'
            ? await this.email.send({
                to: n.recipient!,
                subject: n.subject ?? '',
                text: n.body,
              })
            : await this.whatsapp.send({
                to: n.recipient!,
                template: this.whatsappTemplate(n.template),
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

  /** Plantilla de WhatsApp Business que corresponde al aviso. */
  private whatsappTemplate(template: string): string {
    const t = WHATSAPP_TEMPLATES[template as NotificationTemplate];
    if (!t) throw new Error(`Sin plantilla de WhatsApp para ${template}`);
    return this.config.get<string>(t.env, t.name);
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

  /** El recordatorio solo sale si el turno sigue confirmado y en el mismo horario. */
  private async reminderStillValid(
    bookingId: string | null,
    dedupeKey: string,
  ) {
    if (!bookingId) return false;
    const b = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { status: true, startsAt: true },
    });
    return (
      !!b &&
      b.status === 'CONFIRMED' &&
      dedupeKey.includes(b.startsAt.toISOString())
    );
  }

  private async enqueueReminder(b: BookingForNotification) {
    const biz = b.business;
    if (!biz.remindersEnabled) return;
    const at = new Date(
      b.startsAt.getTime() - biz.reminderHoursBefore * 3600_000,
    );
    if (b.startsAt <= new Date()) return;
    // Si ya pasó el momento ideal (reserva de último momento), sale enseguida.
    await this.enqueue(
      b,
      'booking_reminder',
      b.startsAt.toISOString(),
      at > new Date() ? at : new Date(),
    );
  }

  /**
   * Encola un aviso por email y, para recordatorios con el plan que lo incluye,
   * por WhatsApp. dedupeKey impide duplicados aunque se llame dos veces.
   */
  private async enqueue(
    b: BookingForNotification,
    template: NotificationTemplate,
    variant: string,
    scheduledFor = new Date(),
  ) {
    const biz = b.business;
    const frontend = frontendUrl(this.config);
    const rendered = render(template, {
      businessName: biz.name,
      businessPhone: biz.phone,
      businessAddress: b.branch?.address ?? biz.address,
      customerFirstName: b.customer.firstName,
      serviceName: b.service.name,
      withWhom: b.staff?.displayName ?? b.resource?.name ?? null,
      when: formatWhen(b.startsAt, biz.timezone),
      manageUrl:
        b.manageToken && template !== 'booking_canceled'
          ? `${frontend}/reserva/${b.manageToken}`
          : null,
    });

    const base = {
      businessId: b.businessId,
      bookingId: b.id,
      customerId: b.customerId,
      template,
      scheduledFor,
    };
    const rows: Prisma.NotificationCreateManyInput[] = [];

    if (biz.emailNotificationsEnabled || template === 'booking_reminder') {
      const to = b.customer.email;
      rows.push({
        ...base,
        channel: NotificationChannel.EMAIL,
        recipient: to,
        subject: rendered.subject,
        body: rendered.text,
        dedupeKey: `${template}:${b.id}:EMAIL:${variant}`,
        ...(!to && {
          status: 'SKIPPED',
          lastError: 'El cliente no tiene email',
        }),
      });
    }

    // WhatsApp: incluido desde Business o contratado como adicional. El
    // recordatorio además requiere que el plan tenga recordatorios.
    const sub = biz.subscription;
    const whatsapp = !!sub && hasWhatsApp(sub.plan, sub.whatsappAddon);
    const reminders = sub?.plan.features.includes('reminders') ?? false;
    if (whatsapp && (template !== 'booking_reminder' || reminders)) {
      const to = toWhatsAppNumber(b.customer.phone);
      rows.push({
        ...base,
        channel: NotificationChannel.WHATSAPP,
        recipient: to,
        // Para WhatsApp se guardan los parámetros de la plantilla.
        subject: JSON.stringify(rendered.whatsappParams),
        body: rendered.text,
        dedupeKey: `${template}:${b.id}:WHATSAPP:${variant}`,
        ...(!to && {
          status: 'SKIPPED',
          lastError: 'Sin celular válido para WhatsApp',
        }),
      });
    }

    if (rows.length)
      await this.prisma.notification.createMany({
        data: rows,
        skipDuplicates: true,
      });
  }

  private load(bookingId: string) {
    return this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: bookingInclude,
    });
  }

  /** Una falla al encolar nunca debe romper la reserva. */
  private async safely(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      this.logger.error(
        `No se pudo encolar la notificación: ${(e as Error).message}`,
      );
    }
  }
}

function formatWhen(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}
