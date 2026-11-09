import { PartialType } from '@nestjs/mapped-types';
import { ResourceType } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  ValidateIf,
  Min,
  MinLength,
  Max,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';

export class CreateBranchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateBranchDto extends PartialType(CreateBranchDto) {}

export class CreateServiceDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional() @IsString() @MaxLength(2000) description?: string;

  @IsInt()
  @Min(5)
  @Max(1440)
  durationMinutes!: number;

  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  priceCents!: number;

  @IsOptional() @IsInt() @Min(0) @Max(2_147_483_647) depositCents?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('4', { each: true })
  staffIds?: string[];
}
export class UpdateServiceDto extends PartialType(CreateServiceDto) {}

export class CreateStaffDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName!: string;

  /** Apodo o nombre artístico que ven los clientes (opcional). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(60)
  nickname?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false })
  photoUrl?: string | null;

  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateStaffDto extends PartialType(CreateStaffDto) {}

export class CreateResourceDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional() @IsEnum(ResourceType) type?: ResourceType;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
export class UpdateResourceDto extends PartialType(CreateResourceDto) {}
