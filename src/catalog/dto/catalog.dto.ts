import { PartialType } from '@nestjs/mapped-types';
import { ResourceType } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';

export class CreateBranchDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateBranchDto extends PartialType(CreateBranchDto) {}

export class CreateServiceDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional() @IsString() description?: string;

  @IsInt()
  @Min(5)
  durationMinutes!: number;

  @IsInt()
  @Min(0)
  priceCents!: number;

  @IsOptional() @IsInt() @Min(0) depositCents?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) staffIds?: string[];
}
export class UpdateServiceDto extends PartialType(CreateServiceDto) {}

export class CreateStaffDto {
  @IsString()
  @MinLength(2)
  displayName!: string;

  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateStaffDto extends PartialType(CreateStaffDto) {}

export class CreateResourceDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional() @IsEnum(ResourceType) type?: ResourceType;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateResourceDto extends PartialType(CreateResourceDto) {}
