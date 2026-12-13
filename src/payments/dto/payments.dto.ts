import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class SimulatePaymentDto {
  @IsIn(['approved', 'rejected']) result!: 'approved' | 'rejected';
}

export class SimulateOAuthDto {
  @IsString() state!: string;
  @IsString() redirectUri!: string;
  /** Cuenta de Mercado Pago simulada con la que "inicia sesión" el comercio. */
  @IsString() @MaxLength(40) account!: string;
}

/** Transferencia simulada que entra a una cuenta (solo desarrollo y pruebas). */
export class SimulateTransferDto {
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(60) operationCode?: string;
  @IsOptional() @IsIn(['INTER_PSP', 'INTRA_PSP', 'POINT']) channel?:
    'INTER_PSP' | 'INTRA_PSP' | 'POINT';
  @IsOptional() @IsString() @MaxLength(100) payerName?: string;
  @IsOptional() @IsString() @MaxLength(20) payerTaxId?: string;
}
