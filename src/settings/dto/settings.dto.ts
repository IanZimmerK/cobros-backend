import { BusinessCategory } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Max,
  Min,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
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

  /** Avisos por email (recibos y avisos al dueño). */
  @IsOptional() @IsBoolean() emailNotificationsEnabled?: boolean;

  /** Recordatorios de vencimiento a los clientes. */
  @IsOptional() @IsBoolean() remindersEnabled?: boolean;

  /** Días respecto del vencimiento en que sale un recordatorio (negativo: antes). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(-15, { each: true })
  @Max(60, { each: true })
  reminderOffsets?: number[];
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(8)
  @Max(19)
  reminderHour?: number;

  /** Alias o CBU/CVU que se informa en los recordatorios. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(/^([a-zA-Z0-9.-]{6,20}|\d{22})$/, {
    message: 'Alias o CBU/CVU inválido',
  })
  transferAlias?: string | null;

  /** WhatsApp del dueño para el resumen diario y el aviso de cada pago. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  ownerWhatsapp?: string | null;

  @IsOptional() @IsBoolean() ownerDigestEnabled?: boolean;
  @IsOptional() @IsBoolean() receiptsEnabled?: boolean;
}
