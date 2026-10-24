import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { RequiresFeature } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { CheckoutService } from './checkout.service';
import { AddBookingItemDto, CheckoutDto } from './dto/checkout.dto';

@UseGuards(JwtAuthGuard, TenantGuard)
@RequiresFeature('cash')
@Controller('businesses/:businessId/bookings/:bookingId')
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get('bill')
  bill(
    @Tenant() t: TenantContext,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.checkout.bill(t.businessId, bookingId);
  }

  /** Quien atiende (también el profesional) puede sumar cosas a la cuenta. */
  @Post('items')
  addItem(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: AddBookingItemDto,
  ) {
    return this.checkout.addItem(t.businessId, bookingId, u.sub, dto);
  }

  @Delete('items/:itemId')
  removeItem(
    @Tenant() t: TenantContext,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.checkout.removeItem(t.businessId, bookingId, itemId);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @HttpCode(200)
  @Post('checkout')
  pay(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: CheckoutDto,
  ) {
    return this.checkout.checkout(t.businessId, bookingId, u.sub, dto);
  }
}
