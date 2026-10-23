import { Module } from '@nestjs/common';
import { CashModule } from '../cash/cash.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

@Module({
  imports: [CashModule],
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
