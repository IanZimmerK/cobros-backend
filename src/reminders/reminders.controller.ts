import {
  Controller,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { todayIn } from '../debts/debts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { toWhatsAppNumber } from '../notifications/templates';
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
  ) {}

  /** Encola ya los recordatorios que tocan hoy (sin esperar al horario automático). */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @HttpCode(200)
  @Post('reminders/run')
  async run(@Tenant() t: TenantContext) {
    return { queued: await this.reminders.scheduleReminders(t.businessId) };
  }

  /** Manda ya un recordatorio de esta deuda (uno por día como máximo). */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @HttpCode(200)
  @Post('debts/:id/remind')
  async remind(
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
    const queued = await this.notifications.enqueue({
      businessId: t.businessId,
      channel: 'WHATSAPP',
      template: msg.template,
      params: msg.params,
      body: msg.body,
      recipient,
      dedupeKey: `manual:${debt.id}:${today.toISOString().slice(0, 10)}`,
      customerId: debt.customerId,
      debtId: debt.id,
    });
    return {
      queued,
      body: msg.body,
      reason: !recipient
        ? 'El cliente no tiene un WhatsApp válido'
        : !queued
          ? 'Ya se mandó un recordatorio hoy'
          : null,
    };
  }
}
