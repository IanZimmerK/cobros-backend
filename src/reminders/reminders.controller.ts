import {
  Body,
  Controller,
  HttpCode,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { todayIn } from '../debts/debts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { toWhatsAppNumber } from '../notifications/templates';
import { whatsappMode } from '../notifications/whatsapp-mode';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { RemindersService } from './reminders.service';
import { daysFromDue } from './schedule';
import { reminderMessage } from './templates';

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId')
export class RemindersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: RemindersService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  /** Encola ya los recordatorios que tocan hoy (sin esperar al horario automático). */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @HttpCode(200)
  @Post('reminders/run')
  async run(@Tenant() t: TenantContext) {
    return { queued: await this.reminders.scheduleReminders(t.businessId) };
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @Get('debts/:id/reminder-draft')
  draft(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.remind('manual', t, id);
  }

  /** Manda ya un recordatorio de esta deuda (uno por día como máximo). */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @HttpCode(200)
  @Post('debts/:id/remind')
  async remind(
    @Body('mode') mode: string | undefined,
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const debt = await this.prisma.debt.findFirst({
      where: {
        id,
        businessId: t.businessId,
        status: { in: ['OPEN', 'PARTIAL'] },
      },
      include: { customer: true, business: true },
    });
    if (!debt)
      throw new NotFoundException('No hay una deuda abierta con ese id');
    const today = todayIn(debt.business.timezone);
    const msg = reminderMessage({
      customerName: debt.customer.firstName,
      businessName: debt.business.name,
      balanceCents: debt.expectedCents - debt.paidCents,
      dueDate: debt.dueDate,
      offsetDays: daysFromDue(debt.dueDate, today),
      alias: debt.business.transferAlias,
    });
    const recipient = debt.customer.phone
      ? toWhatsAppNumber(debt.customer.phone)
      : null;
    if (debt.customer.remindersPaused)
      return {
        queued: false,
        body: msg.body,
        reason: 'Recordatorios pausados para este cliente',
      };
    if (!recipient)
      return {
        queued: false,
        body: msg.body,
        reason: 'El cliente no tiene un WhatsApp válido',
      };
    if (mode === 'manual')
      return {
        queued: false,
        // Si el plan manda WhatsApp automático, el panel ofrece enviarlo desde Saldix.
        automatic: await this.notifications.allowsWhatsApp(
          t.businessId,
          msg.template,
        ),
        body: debt.business.transferAlias
          ? msg.body
          : msg.body.replace(
              ' Podés transferir ese monto exacto al alias de siempre.',
              '',
            ),
        recipient,
      };
    if (mode === 'batch') {
      const plan = (
        await this.prisma.businessSubscription.findUnique({
          where: { businessId: t.businessId },
          include: { plan: true },
        })
      )?.plan;
      if (
        !plan ||
        (!plan.features.includes('batch') &&
          !['business', 'enterprise'].includes(plan.code))
      )
        return {
          queued: false,
          reason: 'Activá el módulo de envíos por lote.',
        };
    }
    if (!(await this.notifications.allowsWhatsApp(t.businessId, msg.template)))
      return {
        queued: false,
        body: msg.body,
        reason:
          whatsappMode(this.config) === 'comercio'
            ? 'Usá el envío manual o vinculá WhatsApp Business en Configuración'
            : 'Tu plan no incluye WhatsApp automático. Usá el envío manual o sumá el módulo.',
      };
    const queued = await this.notifications.enqueue({
      businessId: t.businessId,
      channel: 'WHATSAPP',
      template: msg.template,
      params: msg.params,
      body: msg.body,
      recipient,
      dedupeKey: `reminder:${debt.id}:${today.toISOString().slice(0, 10)}`,
      customerId: debt.customerId,
      debtId: debt.id,
    });
    return {
      queued,
      body: msg.body,
      reason: !recipient
        ? 'El cliente no tiene un WhatsApp válido'
        : !queued
          ? 'Ya hay un recordatorio registrado hoy'
          : null,
    };
  }
}
