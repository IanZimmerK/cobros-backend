import { SetMetadata } from '@nestjs/common';
import { MemberRole } from '@prisma/client';

export const ROLES_KEY = 'turnix:roles';
export const Roles = (...roles: MemberRole[]) => SetMetadata(ROLES_KEY, roles);
