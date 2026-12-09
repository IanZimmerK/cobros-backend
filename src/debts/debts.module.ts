import { Module } from '@nestjs/common';
import { DebtsController } from './debts.controller';
import { DebtsService } from './debts.service';
import { DebtImportService } from './import/import.service';

@Module({
  controllers: [DebtsController],
  providers: [DebtsService, DebtImportService],
  exports: [DebtsService],
})
export class DebtsModule {}
