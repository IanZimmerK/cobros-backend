import { BadRequestException, Injectable } from '@nestjs/common';
import { toWhatsAppNumber } from '../notifications/templates';
import { BusinessCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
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
  emailNotificationsEnabled: true,
  remindersEnabled: true,
  reminderOffsets: true,
  reminderHour: true,
  transferAlias: true,
  ownerWhatsapp: true,
  ownerDigestEnabled: true,
  receiptsEnabled: true,
} as const;

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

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

  update(businessId: string, dto: UpdateSettingsDto) {
    if (dto.remindersEnabled && dto.reminderOffsets?.length === 0)
      throw new BadRequestException(
        'Elegí al menos un día de aviso o desactivá los recordatorios.',
      );
    if (dto.ownerWhatsapp && !toWhatsAppNumber(dto.ownerWhatsapp))
      throw new BadRequestException(
        'El WhatsApp del dueño no es un número válido',
      );
    return this.prisma.business.update({
      where: { id: businessId },
      data: {
        ...dto,
        ...(dto.reminderOffsets && {
          reminderOffsets: [...new Set(dto.reminderOffsets)].sort(
            (a, b) => a - b,
          ),
        }),
      },
      select,
    });
  }
}
