import { Module } from '@nestjs/common';
import { CashModule } from '../cash/cash.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentsModule } from '../payments/payments.module';
import { OrdersController, PublicOrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [CashModule, InventoryModule, PaymentsModule],
  controllers: [OrdersController, PublicOrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
