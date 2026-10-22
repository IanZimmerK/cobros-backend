import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { BookingsService } from './bookings.service';
import {
  CreateBookingDto,
  ListBookingsQuery,
  RescheduleBookingDto,
  UpdateBookingStatusDto,
} from './dto/booking.dto';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() query: ListBookingsQuery) {
    return this.bookings.list(t.businessId, query);
  }

  @Roles(...FRONT_DESK)
  @Post()
  create(@Tenant() t: TenantContext, @Body() dto: CreateBookingDto) {
    return this.bookings.create(t.businessId, dto);
  }

  @Roles(...FRONT_DESK)
  @Patch(':id/reschedule')
  reschedule(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleBookingDto,
  ) {
    return this.bookings.reschedule(t.businessId, id, dto);
  }

  @Roles(...FRONT_DESK)
  @Patch(':id/status')
  updateStatus(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBookingStatusDto,
  ) {
    return this.bookings.updateStatus(t.businessId, id, dto);
  }
}
