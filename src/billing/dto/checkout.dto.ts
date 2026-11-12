import { BillingCycle } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateCheckoutDto {
  @IsString() planCode!: string;
  @IsOptional() @IsEnum(BillingCycle) billingCycle?: BillingCycle;
  /**
   * Email de la cuenta de Mercado Pago que va a pagar. El proveedor exige que
   * coincida con quien autoriza el débito; si falta se usa el del usuario.
   */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  payerEmail?: string;
}

export class SimulateDto {
  @IsIn(['approved', 'rejected']) result!: 'approved' | 'rejected';
}
