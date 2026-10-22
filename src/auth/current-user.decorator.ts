import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthedRequest } from '../common/authed-request';
import { JwtPayload } from './jwt-payload';

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): JwtPayload =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);
