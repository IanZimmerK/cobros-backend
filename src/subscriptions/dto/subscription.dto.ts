import { BillingCycle } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class ChangePlanDto {
  @IsString() planCode!: string;
  @IsOptional() @IsEnum(BillingCycle) billingCycle?: BillingCycle;
}
