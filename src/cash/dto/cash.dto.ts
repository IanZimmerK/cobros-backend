import { CashMovementType, PaymentMethod } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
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
} from 'class-validator';

const MAX_CENTS = 2_147_483_647; // Límite de PostgreSQL integer

export class OpenCashDto {
  @IsInt() @Min(0) @Max(MAX_CENTS) openingCents!: number;
}

export class CloseCashDto {
  @IsInt() @Min(0) @Max(MAX_CENTS) countedCents!: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

/** Los cobros con Mercado Pago se registran solos: no se cargan a mano. */
const MANUAL_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.CARD,
  PaymentMethod.TRANSFER,
  PaymentMethod.OTHER,
];

export class CreateMovementDto {
  @IsEnum(CashMovementType) type!: CashMovementType;
  @IsIn(MANUAL_METHODS) method!: PaymentMethod;
  @IsInt() @Min(1) @Max(MAX_CENTS) amountCents!: number;
  @IsString() @MinLength(2) @MaxLength(160) concept!: string;
  @IsOptional() @IsUUID() customerId?: string;
}

export class ChargeBookingDto {
  @IsInt() @Min(1) @Max(MAX_CENTS) amountCents!: number;
  /** true = queda como deuda en la cuenta corriente del cliente. */
  @IsOptional() @IsBoolean() onAccount?: boolean;
  @IsOptional() @IsIn(MANUAL_METHODS) method?: PaymentMethod;
}

export class MovementsQuery {
  @IsDateString() from!: string;
  @IsDateString() to!: string;
}

export class AccountPaymentDto {
  @IsInt() @Min(1) @Max(MAX_CENTS) amountCents!: number;
  @IsIn(MANUAL_METHODS) method!: PaymentMethod;
}

export class AccountAdjustmentDto {
  /** Con signo: positivo suma deuda, negativo la descuenta. */
  @IsInt() @Min(-MAX_CENTS) @Max(MAX_CENTS) amountCents!: number;
  @IsString() @MinLength(2) @MaxLength(160) description!: string;
}
