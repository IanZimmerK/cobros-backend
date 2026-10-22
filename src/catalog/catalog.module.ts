import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { PlanLimitsService } from './plan-limits.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, PlanLimitsService],
  exports: [PlanLimitsService],
})
export class CatalogModule {}
