import { BookingStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
  IsObject,
} from 'class-validator';
import {
  RangeQuery,
  TargetQuery,
} from '../../availability/dto/availability.dto';
import { CreateCustomerDto } from '../../customers/dto/customer.dto';

export class CreateBookingDto extends TargetQuery {
  @IsUUID() serviceId!: string;
  @IsDateString() startsAt!: string;

  /** Cliente existente, o bien `customer` para darlo de alta en el momento. */
  @IsOptional() @IsUUID() customerId?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CreateCustomerDto)
  customer?: CreateCustomerDto;

  @IsOptional() @IsString() notes?: string;
}

export class RescheduleBookingDto extends TargetQuery {
  @IsDateString() startsAt!: string;
}

export class UpdateBookingStatusDto {
  @IsIn([
    BookingStatus.CONFIRMED,
    BookingStatus.CANCELED,
    BookingStatus.COMPLETED,
    BookingStatus.NO_SHOW,
  ])
  status!: BookingStatus;
}

export class ListBookingsQuery extends RangeQuery {
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @IsUUID() resourceId?: string;
}
