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
import { MemberRole } from '@prisma/client';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsOptional, IsUUID } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { RequiresFeature } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { CreateOrderDto, OrdersQuery, PayOrderDto } from './dto/orders.dto';
import { OrdersService } from './orders.service';

class DeliverDto {
  @IsOptional() @IsUUID() branchId?: string;
}

@Controller('public')
export class PublicOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('businesses/:slug/catalog')
  catalog(@Param('slug') slug: string) {
    return this.orders.catalog(slug);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('businesses/:slug/orders')
  place(@Param('slug') slug: string, @Body() dto: CreateOrderDto) {
    return this.orders.place(slug, dto);
  }

  @Get('orders/:token')
  status(@Param('token') token: string) {
    return this.orders.publicStatus(token);
  }
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
@RequiresFeature('inventory')
@Controller('businesses/:businessId/orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() q: OrdersQuery) {
    return this.orders.list(t.businessId, q);
  }

  @HttpCode(200)
  @Post(':id/pay')
  pay(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayOrderDto,
  ) {
    return this.orders.pay(t.businessId, id, u.sub, dto);
  }

  @HttpCode(200)
  @Post(':id/deliver')
  deliver(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeliverDto,
  ) {
    return this.orders.deliver(t.businessId, id, u.sub, dto.branchId);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancel(t.businessId, id);
  }
}
