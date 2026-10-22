import { MemberRole } from '@prisma/client';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateInvitationDto {
  @IsEmail()
  email!: string;

  // El rol OWNER no se delega por invitación.
  @IsIn([MemberRole.ADMIN, MemberRole.RECEPTIONIST, MemberRole.PROFESSIONAL])
  role!: MemberRole;
}

export class AcceptInvitationDto {
  @IsString()
  token!: string;

  // Requeridos solo si el email todavía no tiene cuenta.
  @IsOptional() @IsString() @MinLength(8) password?: string;
  @IsOptional() @IsString() firstName?: string;
  @IsOptional() @IsString() lastName?: string;
}
