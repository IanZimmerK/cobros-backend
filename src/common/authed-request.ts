import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt-payload';
import type { TenantContext } from '../tenancy/tenant.decorator';

export interface AuthedRequest extends Request {
  user: JwtPayload;
  tenant?: TenantContext;
}
