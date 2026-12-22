import { SelectionDto } from './modules';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { ChangePlanDto } from './dto/subscription.dto';
import { AllowWhenReadOnly } from './subscription-access';
import { SubscriptionsService } from './subscriptions.service';

@Controller()
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Post('plans/quote')
  @HttpCode(200)
  quote(@Body() selection: SelectionDto) {
    return this.subscriptions.quote(selection);
  }
  @Get('plans')
  plans() {
    return this.subscriptions.listPlans();
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Get('businesses/:businessId/subscription')
  summary(@Tenant() t: TenantContext) {
    return this.subscriptions.summary(t.businessId);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @AllowWhenReadOnly()
  @HttpCode(200)
  @Post('businesses/:businessId/subscription/change-plan')
  changePlan(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePlanDto,
  ) {
    return this.subscriptions.changePlan(t.businessId, user.sub, dto);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @HttpCode(200)
  @Post('businesses/:businessId/subscription/cancel')
  cancel(@Tenant() t: TenantContext, @CurrentUser() user: JwtPayload) {
    return this.subscriptions.cancel(t.businessId, user.sub);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @HttpCode(200)
  @Post('businesses/:businessId/subscription/resume')
  resume(@Tenant() t: TenantContext, @CurrentUser() user: JwtPayload) {
    return this.subscriptions.resume(t.businessId, user.sub);
  }
}
