import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { BusinessCategory, MemberRole } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { AllowWhenReadOnly } from '../subscriptions/subscription-access';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { UpdateSettingsDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

class ConfirmCategoryDto {
  @IsEnum(BusinessCategory) category!: BusinessCategory;
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(@Tenant() t: TenantContext) {
    return this.settings.get(t.businessId);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Patch()
  update(@Tenant() t: TenantContext, @Body() dto: UpdateSettingsDto) {
    return this.settings.update(t.businessId, dto);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @AllowWhenReadOnly()
  @Patch('category')
  confirmCategory(@Tenant() t: TenantContext, @Body() dto: ConfirmCategoryDto) {
    return this.settings.confirmCategory(t.businessId, dto.category);
  }
}
