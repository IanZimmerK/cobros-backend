import { BusinessCategory, LeadStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  IsObject,
  IsDefined,
} from 'class-validator';
import { PLAN_FEATURES } from './admin.dto';

/** Formulario público "Hablemos" del plan Enterprise. */
export class CreateLeadDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsEmail() @MaxLength(120) email!: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsString() @MinLength(2) @MaxLength(120) company!: string;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) branches?: number;
  @IsOptional() @IsString() @MaxLength(1000) message?: string;
}

export class UpdateLeadDto {
  @IsOptional() @IsEnum(LeadStatus) status?: LeadStatus;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class LeadsQuery {
  @IsOptional() @IsEnum(LeadStatus) status?: LeadStatus;
}

/** Condiciones del plan a medida que se arma para la empresa. */
class CustomPlanDto {
  @IsInt() @Min(0) @Max(1_000_000_000) monthlyPriceCents!: number;
  @IsInt() @Min(0) @Max(2_147_483_647) yearlyPriceCents!: number;
  @IsInt() @Min(1) @Max(10_000) maxStaff!: number;
  @IsInt() @Min(1) @Max(10_000) maxMembers!: number;
  @IsInt() @Min(1) @Max(10_000) maxBranches!: number;
  @IsInt() @Min(0) @Max(10_000) maxResources!: number;
  @IsArray() @IsIn(PLAN_FEATURES, { each: true }) features!: string[];
}

/** Alta de una empresa Enterprise configurada por el equipo de TURNIX. */
export class CreateCustomBusinessDto {
  @IsString() @MinLength(2) @MaxLength(120) businessName!: string;
  @IsEnum(BusinessCategory) category!: BusinessCategory;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsEmail() ownerEmail!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  branches?: string[];
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => CustomPlanDto)
  plan!: CustomPlanDto;
  /** Días de prueba; si no se indica, arranca activa por `months` meses. */
  @IsOptional() @IsInt() @Min(1) @Max(90) trialDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(36) months?: number;
  @IsOptional() @IsUUID() leadId?: string;
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
}
