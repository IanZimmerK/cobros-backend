import { Module } from '@nestjs/common';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { ScheduleService } from './schedule.service';

@Module({
  controllers: [AvailabilityController],
  providers: [AvailabilityService, ScheduleService],
  exports: [ScheduleService],
})
export class AvailabilityModule {}
