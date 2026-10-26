import { Type } from 'class-transformer';
import {
  IsDateString,
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
  IsObject,
} from 'class-validator';
import { TargetQuery } from '../../availability/dto/availability.dto';

export class PublicCustomerDto {
  @IsString() @MinLength(1) @MaxLength(80) firstName!: string;
  @IsString() @MinLength(1) @MaxLength(80) lastName!: string;
  @IsEmail() email!: string;
  @IsString() @MinLength(6) @MaxLength(30) phone!: string;
}

export class PublicBookingDto extends TargetQuery {
  @IsUUID() serviceId!: string;
  @IsDateString() startsAt!: string;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => PublicCustomerDto)
  customer!: PublicCustomerDto;

  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class PublicRescheduleDto {
  @IsDateString() startsAt!: string;
}
