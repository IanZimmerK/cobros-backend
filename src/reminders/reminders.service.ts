import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { hasFeature } from '../billing/pricing';
import { frontendUrl } from '../config/frontend-url';
import { todayIn } from '../debts/debts.service';
import { toWhatsAppNumber } from '../notifications/templates';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DIGEST_FROM_HOUR,
  SEND_FROM_HOUR,
  SEND_UNTIL_HOUR,
  localHour,
  reminderOffsetToday,
} from './schedule';
import {
  ownerDigestEmail,
  ownerPaymentMessage,
  receiptMessage,
  reminderMessage,
} from './templates';

const DAY_MS = 86_400_000;
const OPEN = ['OPEN', 'PARTIAL'] as const;

/**
 * Recordatorios de cobranza por WhatsApp (RF-21 a RF-25):
 * - antes, el día y después del vencimiento, según los días que configure el negocio;
 * - recibo al cliente y aviso al dueño cuando se imputa un pago;
 * - resumen diario al dueño, por email.
 * Todo pasa por la cola de notificaciones con un dedupeKey: correr el proceso
 * dos veces no duplica mensajes. Un recordatorio encolado no sale si la deuda
 * se pagó antes del envío.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 */15 * * * *')
  async run(now = new Date()) {
    const businesses = await this.prisma.business.findMany({
      where: {
        subscription: { status: { in: ['trialing', 'active', 'past_due'] } },
      },
      select: { id: true, timezone: true, reminderHour: true },
    });
    for (const b of businesses) {
      const hour = localHour(b.timezone, now);
      try {
        if (hour >= DIGEST_FROM_HOUR) await this.ownerDigest(b.id, now);
        if (
          hour >= (b.reminderHour ?? SEND_FROM_HOUR) &&
          hour < SEND_UNTIL_HOUR
        )
          await this.scheduleReminders(b.id, now);
      } catch (e) {
        this.logger.warn(
          `Recordatorios de ${b.id} fallaron: ${(e as Error).message}`,
        );
      }
    }
  }

  /** Encola los recordatorios que tocan hoy. Devuelve cuántos encoló. */
  async scheduleReminders(businessId: string, now = new Date()) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      include: {
        subscription: {
          select: {
            status: true,
            whatsappAddon: true,
            plan: { select: { features: true } },
          },
        },
      },
    });
    if (
      !business.remindersEnabled ||
      !(await this.notifications.allowsWhatsApp(businessId))
    )
      return 0;
    if (
      !hasFeature(business.subscription, 'reminders') &&
      !business.subscription?.whatsappAddon
    )
      return 0;
    const offsets = business.reminderOffsets.length
      ? business.reminderOffsets
      : [-3, 0, 3, 7];
    const today = todayIn(business.timezone, now);
    const from = new Date(today.getTime() - Math.max(...offsets, 0) * DAY_MS);
    const to = new Date(today.getTime() - Math.min(...offsets, 0) * DAY_MS);

    const debts = await this.prisma.debt.findMany({
      where: {
        businessId,
        status: { in: [...OPEN] },
        dueDate: { gte: from, lte: to },
        customer: { remindersPaused: false },
      },
      include: {
        customer: { select: { id: true, firstName: true, phone: true } },
      },
    });
    let queued = 0;
    for (const d of debts) {
      const offset = reminderOffsetToday(d.dueDate, today, offsets);
      if (offset === null) continue;
      const msg = reminderMessage({
        customerName: d.customer.firstName,
        businessName: business.name,
        balanceCents: d.expectedCents - d.paidCents,
        dueDate: d.dueDate,
        offsetDays: offset,
        alias: business.transferAlias,
      });
      const created = await this.notifications.enqueue({
        businessId,
        channel: 'WHATSAPP',
        template: msg.template,
        params: msg.params,
        body: msg.body,
        recipient: d.customer.phone ? toWhatsAppNumber(d.customer.phone) : null,
        dedupeKey: `reminder:${d.id}:${today.toISOString().slice(0, 10)}`,
        customerId: d.customer.id,
        debtId: d.id,
      });
      if (created) queued++;
    }
    return queued;
  }

  /**
   * Resumen diario al dueño (una vez por día), por email: es un informe y por
   * WhatsApp Meta lo cobra como marketing.
   */
  async ownerDigest(businessId: string, now = new Date()) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      include: {
        members: {
          where: { role: 'OWNER' },
          include: { user: { select: { email: true } } },
          take: 1,
        },
      },
    });
    const ownerEmail = business.members[0]?.user.email;
    if (!business.ownerDigestEnabled || !ownerEmail) return false;
    const today = todayIn(business.timezone, now);
    const open = { businessId, status: { in: [...OPEN] } };
    const [dueToday, overdue, pendingPayments] = await Promise.all([
      this.prisma.debt.aggregate({
        where: { ...open, dueDate: today },
        _sum: { expectedCents: true, paidCents: true },
        _count: true,
      }),
      this.prisma.debt.aggregate({
        where: { ...open, dueDate: { lt: today } },
        _sum: { expectedCents: true, paidCents: true },
        _count: true,
      }),
      this.prisma.payment.count({
        where: { businessId, matchStatus: { in: ['UNMATCHED', 'PARTIAL'] } },
      }),
    ]);
    const bal = (a: typeof dueToday) =>
      (a._sum.expectedCents ?? 0) - (a._sum.paidCents ?? 0);
    if (!dueToday._count && !overdue._count && !pendingPayments) return false;
    const email = ownerDigestEmail(
      business.name,
      {
        dueTodayCount: dueToday._count,
        dueTodayCents: bal(dueToday),
        overdueCount: overdue._count,
        overdueCents: bal(overdue),
        pendingPayments,
      },
      `${frontendUrl(this.config)}/panel/${businessId}/deudas`,
    );
    return this.notifications.enqueue({
      businessId,
      channel: 'EMAIL',
      template: 'resumen_diario_duenio',
      subject: email.subject,
      body: email.body,
      recipient: ownerEmail,
      dedupeKey: `digest:${businessId}:${today.toISOString().slice(0, 10)}`,
    });
  }

  /**
   * Tras imputar un pago: recibo al cliente, aviso al dueño y se cortan los
   * recordatorios pendientes de las deudas que quedaron pagadas.
   */
  async afterAllocation(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        business: true,
        allocations: {
          where: { reversedAt: null },
          include: { debt: { include: { customer: true } } },
        },
      },
    });
    if (!payment || !payment.allocations.length) return;
    for (const a of payment.allocations)
      if (a.debt.status === 'PAID')
        await this.notifications.cancelPendingForDebt(
          a.debtId,
          'Se pagó la deuda',
        );

    if (!(await this.notifications.allowsWhatsApp(payment.businessId))) return;
    const customerIds = new Set(
      payment.allocations.map((a) => a.debt.customerId),
    );
    for (const id of customerIds) {
      const allocations = payment.allocations.filter(
        (a) => a.debt.customerId === id,
      );
      const customer = allocations[0].debt.customer;
      const paidCents = allocations.reduce((acc, a) => acc + a.amountCents, 0);
      const business = payment.business;

      if (business.receiptsEnabled) {
        const pending = await this.prisma.debt.aggregate({
          where: {
            businessId: business.id,
            customerId: customer.id,
            status: { in: [...OPEN] },
          },
          _sum: { expectedCents: true, paidCents: true },
        });
        const msg = receiptMessage({
          customerName: customer.firstName,
          businessName: business.name,
          paidCents,
          pendingCents:
            (pending._sum.expectedCents ?? 0) - (pending._sum.paidCents ?? 0),
        });
        await this.notifications.enqueue({
          businessId: business.id,
          channel: 'WHATSAPP',
          template: msg.template,
          params: msg.params,
          body: msg.body,
          recipient: customer.phone ? toWhatsAppNumber(customer.phone) : null,
          dedupeKey: `receipt:${payment.id}:${customer.id}:${paidCents}`,
          customerId: customer.id,
          paymentId: payment.id,
        });
      }
      if (business.ownerWhatsapp) {
        const msg = ownerPaymentMessage({
          customerName: customer.firstName,
          paidCents,
          concepts: allocations.map((a) => a.debt.concept),
        });
        await this.notifications.enqueue({
          businessId: business.id,
          channel: 'WHATSAPP',
          template: msg.template,
          params: msg.params,
          body: msg.body,
          recipient: toWhatsAppNumber(business.ownerWhatsapp),
          dedupeKey: `owner-payment:${payment.id}:${customer.id}:${paidCents}`,
          paymentId: payment.id,
        });
      }
    }
  }
}
