import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MaxByteLength } from '../../common/max-byte-length';
import { MAX_IMPORT_ROWS } from './read-sheet';

export class PreviewImportDto {
  @IsString() @MinLength(1) @MaxLength(200) fileName!: string;
  /** Contenido del archivo en base64. */
  @IsString() @MaxByteLength(2_900_000) contentBase64!: string;
  /** Hoja a leer. Por defecto, la que mejor se reconoce. */
  @IsOptional() @IsString() @MaxLength(100) sheet?: string;
  /** Característica para teléfonos sin código de área (p. ej. "362"). */
  @IsOptional() @Matches(/^\d{2,4}$/) defaultAreaCode?: string;
}

export class ImportRowDto {
  @IsInt() @Min(1) line!: number;
  @IsString() @MinLength(1) @MaxLength(200) customerName!: string;
  @IsOptional() @IsString() @MaxLength(200) contactName?: string;
  @IsOptional() @Matches(/^(\d{7,8}|\d{11})$/) taxId?: string;
  @IsOptional() @Matches(/^549\d{10}$/) phone?: string;
  @IsString() @MinLength(1) @MaxLength(200) concept!: string;
  @IsOptional() @IsString() @MaxLength(100) externalRef?: string;
  @IsOptional() @IsISO8601({ strict: true }) issuedAt?: string;
  @IsOptional() @IsISO8601({ strict: true }) dueDate?: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ConfirmImportDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_IMPORT_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows!: ImportRowDto[];
  /** Plazo en días para clientes nuevos o sin plazo, cuando la fila no trae vencimiento. */
  @IsOptional() @IsInt() @Min(0) @Max(365) defaultTermDays?: number;
}
