import { Transform } from 'class-transformer';
import { MaxByteLength } from '../../common/max-byte-length';
import { MemberRole } from '@prisma/client';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  MinLength,
} from 'class-validator';

export class CreateInvitationDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @MaxLength(254)
  @IsEmail()
  email!: string;

  // El rol OWNER no se delega por invitación.
  @IsIn([MemberRole.ADMIN, MemberRole.RECEPTIONIST, MemberRole.PROFESSIONAL])
  role!: MemberRole;
}

export class AcceptInvitationDto {
  @IsString()
  @Matches(/^[a-f0-9]{48}$/)
  token!: string;

  // Requeridos solo si el email todavía no tiene cuenta.
  @IsOptional() @IsString() @MinLength(8) @MaxByteLength(72) password?: string;
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(80) firstName?: string;
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(80) lastName?: string;
}
