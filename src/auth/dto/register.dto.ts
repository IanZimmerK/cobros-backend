import { Type } from 'class-transformer';
import { ValidateNested, IsObject } from 'class-validator';
import { SelectionDto } from '../../subscriptions/modules';
import { Transform } from 'class-transformer';
import { MaxByteLength } from '../../common/max-byte-length';
import { BusinessCategory } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SelectionDto)
  selection?: SelectionDto;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @MaxLength(254)
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxByteLength(72)
  password!: string;

  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @Matches(/\S/, { message: 'El campo no puede estar vacío' })
  @MaxLength(80)
  firstName!: string;

  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @Matches(/\S/, { message: 'El campo no puede estar vacío' })
  @MaxLength(80)
  lastName!: string;

  @IsString()
  @MinLength(2)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @Matches(/\S/, { message: 'El campo no puede estar vacío' })
  @MaxLength(120)
  businessName!: string;

  @IsOptional()
  @IsEnum(BusinessCategory)
  category?: BusinessCategory;

  @IsOptional()
  @Matches(/^(starter|pro|business|flex-[0-9a-f]{24})$/)
  planCode?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(160) address?: string;
  @IsOptional()
  @Matches(/^([a-zA-Z0-9.-]{6,20}|\d{22})$/)
  transferAlias?: string;
  @IsOptional() @IsIn(['due', 'before', 'followup']) reminderSchedule?: string;
}
