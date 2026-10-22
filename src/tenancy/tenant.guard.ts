import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MemberRole } from '@prisma/client';
import type { AuthedRequest } from '../common/authed-request';
import { PrismaService } from '../prisma/prisma.service';
import { ROLES_KEY } from './roles.decorator';

/**
 * Resuelve el tenant desde la ruta (:businessId) y verifica que el usuario
 * sea miembro de esa empresa con alguno de los roles requeridos.
 * Debe ir después de JwtAuthGuard.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const user = req.user;
    const businessId = req.params.businessId as string | undefined;
    if (!user || !businessId) throw new ForbiddenException();

    const membership = await this.prisma.membership.findUnique({
      where: { userId_businessId: { userId: user.sub, businessId } },
    });
    if (!membership) throw new ForbiddenException('Sin acceso a esta empresa');

    const required = this.reflector.getAllAndOverride<MemberRole[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (required?.length && !required.includes(membership.role)) {
      throw new ForbiddenException('Permisos insuficientes');
    }
    req.tenant = { businessId, role: membership.role };
    return true;
  }
}
