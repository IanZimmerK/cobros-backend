import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import {
  EnterpriseAdminController,
  PublicLeadsController,
} from './enterprise.controller';
import { EnterpriseService } from './enterprise.service';
import { SuperAdminGuard } from './super-admin.guard';

@Module({
  imports: [PaymentsModule],
  controllers: [
    AdminController,
    EnterpriseAdminController,
    PublicLeadsController,
  ],
  providers: [AdminService, EnterpriseService, SuperAdminGuard],
})
export class AdminModule {}
