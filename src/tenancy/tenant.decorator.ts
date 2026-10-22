import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import type { AuthedRequest } from '../common/authed-request';

export interface TenantContext {
  businessId: string;
  role: MemberRole;
}

export const Tenant = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): TenantContext =>
    ctx.switchToHttp().getRequest<AuthedRequest>().tenant!,
);
