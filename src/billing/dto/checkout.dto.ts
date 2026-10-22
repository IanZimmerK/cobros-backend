import { BillingCycle } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString } from 'class-validator';

export class CreateCheckoutDto {
  @IsString() planCode!: string;
  @IsOptional() @IsEnum(BillingCycle) billingCycle?: BillingCycle;
}

export class SimulateDto {
  @IsIn(['approved', 'rejected']) result!: 'approved' | 'rejected';
}
