import { IsIn, IsString, MaxLength } from 'class-validator';

export class SimulatePaymentDto {
  @IsIn(['approved', 'rejected']) result!: 'approved' | 'rejected';
}

export class SimulateOAuthDto {
  @IsString() state!: string;
  @IsString() redirectUri!: string;
  /** Cuenta de Mercado Pago simulada con la que "inicia sesión" el comercio. */
  @IsString() @MaxLength(40) account!: string;
}
