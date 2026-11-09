import { OmitType, PartialType } from '@nestjs/mapped-types';
import {
  TournamentFeeMode,
  TournamentFormat,
  TournamentSport,
  TournamentStatus,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class PrizeDto {
  @IsInt() @Min(1) @Max(50) place!: number;
  @IsIn(['CASH', 'OTHER']) kind!: 'CASH' | 'OTHER';
  @IsOptional() @IsInt() @Min(0) amountCents?: number;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
}

export class CreateTournamentDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsEnum(TournamentSport) sport!: TournamentSport;
  @IsInt() @Min(1) @Max(30) playersPerTeam!: number;

  @IsOptional() @IsInt() @Min(0) @Max(30) maxSubstitutes?: number;
  @IsOptional() @IsEnum(TournamentFormat) format?: TournamentFormat;
  @IsOptional() @IsEnum(TournamentFeeMode) feeMode?: TournamentFeeMode;
  @IsOptional() @IsInt() @Min(0) feeCents?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(2)
  @Max(512)
  maxTeams?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(60)
  category?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  startsOn?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  endsOn?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsISO8601()
  registrationClosesOn?: string | null;

  @IsOptional() @IsBoolean() publicSignup?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  rules?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PrizeDto)
  prizes?: PrizeDto[];
}

export class UpdateTournamentDto extends PartialType(CreateTournamentDto) {
  @IsOptional() @IsEnum(TournamentStatus) status?: TournamentStatus;
}

export class PlayerDto {
  @IsString() @MinLength(2) @MaxLength(120) fullName!: string;

  @IsString()
  @Matches(/^[0-9. -]{6,15}$/, {
    message: 'El DNI tiene que tener solo números',
  })
  dni!: string;

  @IsOptional() @IsBoolean() substitute?: boolean;
}

export class CreateTeamDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(40)
  captainPhone?: string | null;

  @IsOptional() @IsBoolean() paid?: boolean;

  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => PlayerDto)
  players!: PlayerDto[];
}

export class UpdateTeamDto extends PartialType(CreateTeamDto) {}

/** Inscripción desde la página pública: sin marcar el pago y con teléfono obligatorio. */
export class PublicTeamDto extends OmitType(CreateTeamDto, [
  'paid',
  'captainPhone',
] as const) {
  @IsString() @MinLength(6) @MaxLength(40) captainPhone!: string;
}
