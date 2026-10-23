import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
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
  ExtendTrialDto,
  SetStatusDto,
  WebhooksQuery,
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
