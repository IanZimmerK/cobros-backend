import { DebtStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateDebtDto {
  @IsOptional() @IsInt() @Min(1) @Max(12) installments?: number;
  @IsUUID() customerId!: string;
  @IsString() @MinLength(1) @Matches(/\S/) @MaxLength(200) concept!: string;
  /** Importe en centavos. */
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  /** Fecha de emisión (YYYY-MM-DD). Por defecto, hoy. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  issuedAt?: string;
  /** Vencimiento (YYYY-MM-DD). Por defecto, emisión + plazo habitual del cliente. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  dueDate?: string;
  @IsOptional() @IsString() @MaxLength(100) externalRef?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ListDebtsQuery {
  @IsOptional() @IsEnum(DebtStatus) status?: DebtStatus;
  /** Solo abiertas o con pago parcial. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  open?: boolean;
  @IsOptional() @IsUUID() customerId?: string;
  /** Solo vencidas (abiertas o parciales con vencimiento pasado). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;
}

export class MonthlyCloseDto {
  /** Mes a cerrar, "YYYY-MM". */
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period!: string;
  /** Vencimiento del resumen (YYYY-MM-DD). */
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) dueDate!: string;
  /** Solo estos clientes; vacío: todos los que tengan deudas del mes. */
  @IsOptional() @IsUUID('4', { each: true }) customerIds?: string[];
  /** true: solo muestra qué se agruparía, sin guardar. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class CancelDebtDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
