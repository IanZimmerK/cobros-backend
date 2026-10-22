import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SlotsQuery } from '../availability/dto/availability.dto';
import { PublicBookingDto, PublicRescheduleDto } from './dto/public.dto';
import { PublicService } from './public.service';

/** Endpoints sin autenticación, con límite de pedidos por IP. */
@UseGuards(ThrottlerGuard)
@Controller('public')
export class PublicController {
  constructor(private readonly portal: PublicService) {}

  @Get('businesses/:slug')
  profile(@Param('slug') slug: string) {
    return this.portal.profile(slug);
  }

  @Get('businesses/:slug/availability')
  slots(@Param('slug') slug: string, @Query() query: SlotsQuery) {
    return this.portal.slots(slug, query);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('businesses/:slug/bookings')
  book(@Param('slug') slug: string, @Body() dto: PublicBookingDto) {
    return this.portal.book(slug, dto);
  }

  @Get('bookings/:token')
  get(@Param('token') token: string) {
    return this.portal.getByToken(token);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('bookings/:token/cancel')
  cancel(@Param('token') token: string) {
    return this.portal.cancelByToken(token);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('bookings/:token/reschedule')
  reschedule(@Param('token') token: string, @Body() dto: PublicRescheduleDto) {
    return this.portal.rescheduleByToken(token, dto);
  }
}
