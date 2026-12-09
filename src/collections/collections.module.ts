import { Module } from '@nestjs/common';
import { CollectionsController } from './collections.controller';
import { ReconciliationService } from './reconciliation.service';

@Module({
  controllers: [CollectionsController],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class CollectionsModule {}
