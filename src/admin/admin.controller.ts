import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { AdminService } from './admin.service';
import {
  BusinessesQuery,
  ChangePlanAdminDto,
  ExtendTrialDto,
  GrantAdminDto,
  SetStatusDto,
  UpdatePlanDto,
  WebhooksQuery,
  WhatsappAddonDto,
} from './dto/admin.dto';
import { SuperAdminGuard } from './super-admin.guard';

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  @Get('businesses')
  businesses(@Query() q: BusinessesQuery) {
    return this.admin.businesses(q);
  }

  @Get('businesses/:id')
  business(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.business(id);
  }

  @HttpCode(200)
  @Post('businesses/:id/subscription/extend-trial')
  extendTrial(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: JwtPayload,
    @Body() dto: ExtendTrialDto,
  ) {
    return this.admin.extendTrial(id, u.sub, dto);
  }

  @HttpCode(200)
  @Post('businesses/:id/subscription/status')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: JwtPayload,
    @Body() dto: SetStatusDto,
  ) {
    return this.admin.setStatus(id, u.sub, dto);
  }

  @HttpCode(200)
  @Post('businesses/:id/subscription/plan')
  changePlan(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: JwtPayload,
    @Body() dto: ChangePlanAdminDto,
  ) {
    return this.admin.changePlan(id, u.sub, dto);
  }

  @HttpCode(200)
  @Post('businesses/:id/subscription/whatsapp')
  setWhatsapp(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: JwtPayload,
    @Body() dto: WhatsappAddonDto,
  ) {
    return this.admin.setWhatsappAddon(id, u.sub, dto);
  }

  @Get('plans')
  plans() {
    return this.admin.plans();
  }

  @Patch('plans/:code')
  updatePlan(
    @Param('code') code: string,
    @CurrentUser() u: JwtPayload,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.admin.updatePlan(code, u.sub, dto);
  }

  @Get('team')
  team() {
    return this.admin.team();
  }

  @Post('team')
  grant(@CurrentUser() u: JwtPayload, @Body() dto: GrantAdminDto) {
    return this.admin.grantAdmin(dto.email, u.sub);
  }

  @Delete('team/:userId')
  revoke(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() u: JwtPayload,
  ) {
    return this.admin.revokeAdmin(userId, u.sub);
  }

  @Get('webhooks')
  webhooks(@Query() q: WebhooksQuery) {
    return this.admin.webhooks(q.status);
  }

  @HttpCode(200)
  @Post('webhooks/:id/retry')
  retryWebhook(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: JwtPayload,
  ) {
    return this.admin.retryWebhook(id, u.sub);
  }

  @Get('audit')
  audit(@Query('businessId') businessId?: string) {
    return this.admin.auditLog(businessId);
  }
}
