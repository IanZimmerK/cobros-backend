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
  @IsIn(['starter', 'pro', 'business'])
  planCode?: string;
}
