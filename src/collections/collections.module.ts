import { Module } from '@nestjs/common';
import { RemindersModule } from '../reminders/reminders.module';
import { CollectionsController } from './collections.controller';
import { ReconciliationService } from './reconciliation.service';

@Module({
  imports: [RemindersModule],
  controllers: [CollectionsController],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class CollectionsModule {}
