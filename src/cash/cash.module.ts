import { Module } from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { CashController } from './cash.controller';
import { CashService } from './cash.service';

@Module({
  controllers: [CashController],
  providers: [CashService, AccountsService],
  exports: [CashService, AccountsService],
})
export class CashModule {}
