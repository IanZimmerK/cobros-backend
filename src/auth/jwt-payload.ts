import { PlatformRole } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  version?: number;
  email: string;
  platformRole: PlatformRole;
}
