import { Transform } from 'class-transformer';
import { MaxByteLength } from '../../common/max-byte-length';
import { IsEmail, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @MaxLength(254)
  @IsEmail()
  email!: string;

  @IsString()
  @MaxByteLength(72)
  password!: string;
}
