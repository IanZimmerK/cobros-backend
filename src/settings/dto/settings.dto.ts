import { BusinessCategory, OnlinePaymentMode } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Matches,
  MinLength,
  IsUrl,
  ValidateIf,
} from 'class-validator';

export class UpdateSettingsDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsEnum(BusinessCategory) category?: BusinessCategory;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(160) address?: string;

  /** Imágenes subidas con /media (o null para quitarlas). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false })
  logoUrl?: string | null;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false })
  bannerUrl?: string | null;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/)
  brandColor?: string | null;

  @IsOptional() @IsBoolean() onlineBookingEnabled?: boolean;

  /** Anticipación mínima para reservar online (0 a 7 días). */
  @IsOptional() @IsInt() @Min(0) @Max(10080) minAdvanceMinutes?: number;

  /** Hasta cuántos días hacia adelante se puede reservar. */
  @IsOptional() @IsInt() @Min(1) @Max(365) maxAdvanceDays?: number;

  /** Hasta cuánto antes del turno el cliente puede cancelar o reprogramar. */
  @IsOptional() @IsInt() @Min(0) @Max(10080) cancellationWindowMinutes?: number;

  /** Cada cuántos minutos se ofrece un turno; vacío = según la duración del servicio. */
  @IsOptional()
  @IsIn([null, 5, 10, 15, 20, 30, 45, 60])
  slotStepMinutes?: number | null;

  /** Cobro online al reservar: nada, la seña de cada servicio o el total. */
  @IsOptional()
  @IsEnum(OnlinePaymentMode)
  onlinePaymentMode?: OnlinePaymentMode;

  /** Minutos que se reserva el turno esperando el pago (5 a 60). */
  @IsOptional() @IsInt() @Min(5) @Max(60) paymentHoldMinutes?: number;

  /** Email al cliente al confirmar, reprogramar o cancelar su turno. */
  @IsOptional() @IsBoolean() emailNotificationsEnabled?: boolean;

  /** Recordatorio antes del turno (email y, según el plan, WhatsApp). */
  @IsOptional() @IsBoolean() remindersEnabled?: boolean;

  @IsOptional() @IsInt() @Min(1) @Max(72) reminderHoursBefore?: number;
}
