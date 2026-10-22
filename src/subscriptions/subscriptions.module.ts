import { Global, Module } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

/** Global: TenantGuard y los módulos de negocio consultan la suscripción y sus cupos. */
@Global()
@Module({
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, PlanLimitsService],
  exports: [SubscriptionsService, PlanLimitsService],
})
export class SubscriptionsModule {}
