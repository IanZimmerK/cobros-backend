import { BusinessCategory } from '@prisma/client';
import {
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
}
