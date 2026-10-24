import { OrderPaymentMode, OrderStatus, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { COUNTER_METHODS } from '../../checkout/dto/checkout.dto';
import { PublicCustomerDto } from '../../public/dto/public.dto';

class OrderItemDto {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(100) quantity!: number;
}

/** Pedido del catálogo online (se retira en el local). */
export class CreateOrderDto {
  @ValidateNested() @Type(() => PublicCustomerDto) customer!: PublicCustomerDto;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items!: OrderItemDto[];
  @IsEnum(OrderPaymentMode) paymentMode!: OrderPaymentMode;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class OrdersQuery {
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
}

export class PayOrderDto {
  @IsIn(COUNTER_METHODS) method!: PaymentMethod;
}
