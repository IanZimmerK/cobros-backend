import { SubscriptionStatus, WebhookStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class BusinessesQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsEnum(SubscriptionStatus) status?: SubscriptionStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

/** Toda acción de soporte lleva un motivo: queda en la auditoría. */
class WithReason {
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
}

export class ExtendTrialDto extends WithReason {
  @IsInt() @Min(1) @Max(90) days!: number;
}

export class SetStatusDto extends WithReason {
  @IsIn(['active', 'suspended', 'canceled']) status!:
    'active' | 'suspended' | 'canceled';
  /** Para "active": meses bonificados hasta la próxima renovación. */
  @IsOptional() @IsInt() @Min(1) @Max(12) months?: number;
}

export class WebhooksQuery {
  @IsOptional() @IsEnum(WebhookStatus) status?: WebhookStatus;
}

export class ChangePlanAdminDto extends WithReason {
  @IsString() planCode!: string;
}

export class GrantAdminDto {
  @IsEmail() email!: string;
}

export const PLAN_FEATURES = [
  'bookings',
  'public_portal',
  'online_payments',
  'reminders',
  'cash',
  'inventory',
  'reports',
  'api',
  'whatsapp',
] as const;

/** Edición de un plan: precios, cupos, funciones y lo que muestra /precios. */
export class UpdatePlanDto extends WithReason {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(40) name?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) monthlyPriceCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000_000) yearlyPriceCents?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxStaff?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxMembers?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000) maxBranches?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) maxResources?: number;
  @IsOptional() @IsInt() @Min(0) @Max(90) trialDays?: number;
  @IsOptional()
  @IsArray()
  @IsIn(PLAN_FEATURES, { each: true })
  features?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  highlights?: string[];
  /** Adicional de WhatsApp (por mes); null = el plan no lo ofrece. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  whatsappAddonPriceCents?: number | null;
  @IsOptional() @IsBoolean() featured?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  /** Si cambia el precio: ajustar también los débitos automáticos vigentes. */
  @IsOptional() @IsBoolean() updateDebits?: boolean;
}

export class WhatsappAddonDto extends WithReason {
  @IsBoolean() enabled!: boolean;
}
