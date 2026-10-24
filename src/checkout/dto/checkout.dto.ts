import { PaymentMethod } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const MAX_CENTS = 100_000_000_00;

/** Lo que el local cobra en persona: efectivo, posnet, transferencia u otro. */
export const COUNTER_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.CARD,
  PaymentMethod.TRANSFER,
  PaymentMethod.MERCADOPAGO,
  PaymentMethod.OTHER,
];

/** Producto del catálogo o servicio extra que se suma al turno. */
export class AddBookingItemDto {
  @ValidateIf((o: AddBookingItemDto) => !o.serviceId)
  @IsUUID()
  productId?: string;
  @ValidateIf((o: AddBookingItemDto) => !o.productId)
  @IsUUID()
  serviceId?: string;
  @IsInt() @Min(1) @Max(1000) quantity!: number;
}

export class CheckoutDto {
  /** Medio con el que paga lo que falta; ignorado si va a cuenta corriente. */
  @IsOptional() @IsIn(COUNTER_METHODS) method?: PaymentMethod;
  /** Lo que falta queda como deuda en la cuenta del cliente. */
  @IsOptional() @IsBoolean() onAccount?: boolean;
  /** Cobro parcial (por defecto, todo lo que falta). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_CENTS) amountCents?: number;
}
