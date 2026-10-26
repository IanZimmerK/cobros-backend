import { PartialType } from '@nestjs/mapped-types';
import { PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  IsUrl,
  ValidateIf,
  ValidateNested,
  IsObject,
} from 'class-validator';

const MAX_CENTS = 2_147_483_647;
const MAX_QTY = 100_000;

export class CreateProductDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(60) sku?: string;
  @IsInt() @Min(0) @Max(MAX_CENTS) priceCents!: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS) costCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_QTY) minStock?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  /** Catálogo online. */
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false })
  imageUrl?: string | null;
  @IsOptional() @IsBoolean() onlineAvailable?: boolean;
}
export class UpdateProductDto extends PartialType(CreateProductDto) {}

export class StockMoveDto {
  @IsUUID() productId!: string;
  @IsUUID() branchId!: string;
  @IsIn(['PURCHASE', 'ADJUSTMENT', 'USE']) type!:
    'PURCHASE' | 'ADJUSTMENT' | 'USE';
  /** PURCHASE y USE: cantidad positiva. ADJUSTMENT: con signo (+ sobrante, − faltante). */
  @IsInt() @NotEquals(0) @Min(-MAX_QTY) @Max(MAX_QTY) quantity!: number;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class SaleItemDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(MAX_QTY) quantity!: number;
}

const SALE_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.CARD,
  PaymentMethod.TRANSFER,
  PaymentMethod.OTHER,
];

export class SaleDto {
  @IsUUID() branchId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];

  @IsOptional() @IsIn(SALE_METHODS) method?: PaymentMethod;
  /** Venta a cuenta corriente: requiere cliente. */
  @IsOptional() @IsBoolean() onAccount?: boolean;
  @IsOptional() @IsUUID() customerId?: string;
}

export class ProductsQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @Type(() => Boolean) @IsBoolean() lowStock?: boolean;
}
