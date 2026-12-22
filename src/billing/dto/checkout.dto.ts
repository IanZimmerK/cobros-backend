import { Type } from 'class-transformer';
import { ValidateNested, IsObject } from 'class-validator';
import { SelectionDto } from '../../subscriptions/modules';
import { BillingCycle } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString } from 'class-validator';

export class CreateCheckoutDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SelectionDto)
  selection?: SelectionDto;

  @IsString() planCode!: string;
  @IsOptional() @IsEnum(BillingCycle) billingCycle?: BillingCycle;
}

export class SimulateDto {
  @IsIn(['approved', 'rejected']) result!: 'approved' | 'rejected';
}
