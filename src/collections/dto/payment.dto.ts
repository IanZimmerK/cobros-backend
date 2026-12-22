import { PaymentMatchStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class AllocationItemDto {
  @IsUUID() debtId!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
}

export class AllocateDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AllocationItemDto)
  items!: AllocationItemDto[];
}

export class ManualPaymentDto {
  @IsOptional() @IsUUID('4') requestId?: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  @IsOptional() @IsISO8601() receivedAt?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  /** Deudas que cancela este pago. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AllocationItemDto)
  allocations?: AllocationItemDto[];
}

export class IgnorePaymentDto {
  @IsBoolean() ignored!: boolean;
}

export class ListPaymentsQuery {
  @IsOptional() @IsEnum({ review: 'review' }) queue?: string;
  @IsOptional() @IsEnum(PaymentMatchStatus) status?: PaymentMatchStatus;
  @IsOptional() @IsUUID() customerId?: string;
}
