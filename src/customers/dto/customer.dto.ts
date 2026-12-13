import { PartialType } from '@nestjs/mapped-types';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

const digitsOnly = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\D/g, '') : value;

export class CreateCustomerDto {
  /** Nombre o razón social. */
  @IsString() @MinLength(1) firstName!: string;
  /** Contacto o apellido (opcional para comercios). */
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsEmail() email?: string;
  /** WhatsApp del cliente: a este número salen los recordatorios. */
  @IsOptional() @IsString() phone?: string;
  /** CUIT (11 dígitos) o DNI (7 u 8). Se guardan solo los dígitos. */
  @IsOptional()
  @Transform(digitsOnly)
  @Matches(/^(\d{7,8}|\d{11})$/, { message: 'CUIT o DNI inválido' })
  taxId?: string;
  /** Plazo habitual en días para calcular el vencimiento de sus deudas. */
  @IsOptional() @IsInt() @Min(0) @Max(365) paymentTermDays?: number;
  @IsOptional() @IsBoolean() remindersPaused?: boolean;
  @IsOptional() @IsString() notes?: string;
}

export class SearchCustomersQuery {
  @IsOptional() @IsString() q?: string;
}

export class UpdateCustomerDto extends PartialType(CreateCustomerDto) {}
