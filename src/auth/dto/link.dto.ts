import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { MaxByteLength } from '../../common/max-byte-length';

export class RequestResetDto {
  @IsEmail() @MaxLength(254) email!: string;
}
export class LinkDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token!: string;
}
export class ResetDto extends LinkDto {
  @IsString() @MinLength(8) @MaxByteLength(72) password!: string;
}
