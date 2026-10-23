import { SubscriptionStatus, WebhookStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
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
