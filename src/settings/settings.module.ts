import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [PaymentsModule],
  controllers: [SettingsController],
  providers: [SettingsService],
})
export class SettingsModule {}
