import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole, NotificationStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { NotificationsService } from './notifications.service';

class ListNotificationsQuery {
  @IsOptional() @IsEnum(NotificationStatus) status?: NotificationStatus;
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Roles(MemberRole.OWNER, MemberRole.ADMIN)
@Controller('businesses/:businessId/notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() q: ListNotificationsQuery) {
    return this.notifications.list(t.businessId, q.status);
  }

  @HttpCode(200)
  @Post(':id/retry')
  retry(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.retry(t.businessId, id);
  }
}
