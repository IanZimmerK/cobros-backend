import { Injectable } from '@nestjs/common';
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
  timezone: true,
  onlineBookingEnabled: true,
  minAdvanceMinutes: true,
  maxAdvanceDays: true,
  cancellationWindowMinutes: true,
  slotStepMinutes: true,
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

  update(businessId: string, dto: UpdateSettingsDto) {
    return this.prisma.business.update({
      where: { id: businessId },
      data: dto,
      select,
    });
  }
}
