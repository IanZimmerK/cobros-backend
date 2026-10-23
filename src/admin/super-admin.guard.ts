import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { AuthedRequest } from '../common/authed-request';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Panel central de TURNIX. Va después de JwtAuthGuard y vuelve a leer el rol en
 * la base: quitarle el rol a alguien corta el acceso aunque su token siga vigente.
 */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    const { user } = ctx.switchToHttp().getRequest<AuthedRequest>();
    const found =
      user &&
      (await this.prisma.user.findUnique({
        where: { id: user.sub },
        select: { platformRole: true },
      }));
    if (found?.platformRole !== 'SUPER_ADMIN')
      throw new ForbiddenException('Solo para el equipo de TURNIX');
    return true;
  }
}
