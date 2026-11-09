import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { BusinessCategory } from '@prisma/client';
import { ConnectionsService } from '../payments/connections.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { UpdateSettingsDto } from './dto/settings.dto';

const select = {
  id: true,
  name: true,
  slug: true,
  category: true,
  description: true,
  phone: true,
  address: true,
  logoUrl: true,
  bannerUrl: true,
  brandColor: true,
  categoryConfirmedAt: true,
  timezone: true,
  onlineBookingEnabled: true,
  minAdvanceMinutes: true,
  maxAdvanceDays: true,
  cancellationWindowMinutes: true,
  slotStepMinutes: true,
  onlinePaymentMode: true,
  paymentHoldMinutes: true,
  emailNotificationsEnabled: true,
  remindersEnabled: true,
  reminderHoursBefore: true,
} as const;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  get(businessId: string) {
    return this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select,
    });
  }

  /** Rubro elegido al terminar la prueba; se guarda aunque la cuenta esté en solo lectura. */
  confirmCategory(businessId: string, category: BusinessCategory) {
    return this.prisma.business.update({
      where: { id: businessId },
      data: { category, categoryConfirmedAt: new Date() },
      select,
    });
  }

  async update(businessId: string, dto: UpdateSettingsDto) {
    if (dto.onlinePaymentMode && dto.onlinePaymentMode !== 'OFF') {
      const { plan } = await this.subscriptions.current(businessId);
      if (!plan.features.includes('online_payments')) {
        throw new ForbiddenException(
          `Tu plan ${plan.name} no incluye cobros online. Mejorá tu plan para usarlos.`,
        );
      }
      if (!(await this.connections.isConnected(businessId))) {
        throw new BadRequestException(
          'Conectá tu cuenta de Mercado Pago antes de activar los cobros online.',
        );
      }
    }
    return this.prisma.business.update({
      where: { id: businessId },
      data: dto,
      select,
    });
  }
}
