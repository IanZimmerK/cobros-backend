import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
  IsObject,
} from 'class-validator';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Profesional o recurso cuya agenda se consulta o modifica (uno de los dos). */
export class TargetQuery {
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @IsUUID() resourceId?: string;
}

export class WeeklyRuleDto {
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsInt() @Min(0) @Max(1440) startMinute!: number;
  @IsInt() @Min(0) @Max(1440) endMinute!: number;
}

export class ReplaceRulesDto extends TargetQuery {
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => WeeklyRuleDto)
  rules!: WeeklyRuleDto[];
}

export class CreateBlockDto extends TargetQuery {
  @IsDateString() startsAt!: string;
  @IsDateString() endsAt!: string;
  @IsOptional() @IsString() reason?: string;
}

export class RangeQuery {
  @IsDateString() from!: string;
  @IsDateString() to!: string;
}

export class SlotsQuery extends TargetQuery {
  @IsUUID() serviceId!: string;

  @Matches(LOCAL_DATE, { message: 'date debe tener formato YYYY-MM-DD' })
  date!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  stepMinutes?: number;
}
