import { Module } from '@nestjs/common';
import { InsightsController } from './insights.controller';
import { InsightsService } from './insights.service';
import { PublicStatementController } from './public-statement.controller';
import { StatementService } from './statement.service';

@Module({
  controllers: [InsightsController, PublicStatementController],
  providers: [InsightsService, StatementService],
  exports: [InsightsService],
})
export class InsightsModule {}
