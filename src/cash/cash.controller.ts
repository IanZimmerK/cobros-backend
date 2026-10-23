import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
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
import { AccountsService } from './accounts.service';
import { CashService } from './cash.service';
import {
  AccountAdjustmentDto,
  AccountPaymentDto,
  ChargeBookingDto,
  CloseCashDto,
  CreateMovementDto,
  MovementsQuery,
  OpenCashDto,
} from './dto/cash.dto';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Roles(...FRONT_DESK)
@RequiresFeature('cash')
@Controller('businesses/:businessId')
export class CashController {
  constructor(
    private readonly cash: CashService,
    private readonly accounts: AccountsService,
  ) {}

  @Get('cash/current')
  current(@Tenant() t: TenantContext) {
    return this.cash.current(t.businessId);
  }

  @Post('cash/open')
  open(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Body() dto: OpenCashDto,
  ) {
    return this.cash.open(t.businessId, u.sub, dto);
  }

  @Post('cash/close')
  close(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Body() dto: CloseCashDto,
  ) {
    return this.cash.close(t.businessId, u.sub, dto);
  }

  @Get('cash/sessions')
  sessions(@Tenant() t: TenantContext) {
    return this.cash.sessions(t.businessId);
  }

  @Get('cash/movements')
  movements(@Tenant() t: TenantContext, @Query() q: MovementsQuery) {
    return this.cash.movements(t.businessId, new Date(q.from), new Date(q.to));
  }

  @Post('cash/movements')
  addMovement(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Body() dto: CreateMovementDto,
  ) {
    return this.cash.addManual(t.businessId, u.sub, dto);
  }

  @Post('bookings/:bookingId/charge')
  charge(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: ChargeBookingDto,
  ) {
    return this.accounts.chargeBooking(t.businessId, bookingId, u.sub, dto);
  }

  @Get('customers/:customerId/account')
  statement(
    @Tenant() t: TenantContext,
    @Param('customerId', ParseUUIDPipe) customerId: string,
  ) {
    return this.accounts.statement(t.businessId, customerId);
  }

  @Post('customers/:customerId/account/payments')
  pay(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body() dto: AccountPaymentDto,
  ) {
    return this.accounts.registerPayment(t.businessId, customerId, u.sub, dto);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Post('customers/:customerId/account/adjustments')
  adjust(
    @Tenant() t: TenantContext,
    @CurrentUser() u: JwtPayload,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body() dto: AccountAdjustmentDto,
  ) {
    return this.accounts.adjust(t.businessId, customerId, u.sub, dto);
  }
}
