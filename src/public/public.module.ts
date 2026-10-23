import { Module } from '@nestjs/common';
import { AvailabilityModule } from '../availability/availability.module';
import { BookingsModule } from '../bookings/bookings.module';
import { PaymentsModule } from '../payments/payments.module';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';

@Module({
  imports: [AvailabilityModule, BookingsModule, PaymentsModule],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
