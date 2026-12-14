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
import { hasFeature } from '../billing/pricing';
import { isReadOnly } from '../subscriptions/lifecycle';
import {
  ALLOW_READ_ONLY_KEY,
  FEATURE_KEY,
  type PlanFeatureCode,
} from '../subscriptions/subscription-access';
import {
  PaymentRequiredException,
  SubscriptionsService,
} from '../subscriptions/subscriptions.service';
import { ROLES_KEY } from './roles.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Resuelve el tenant desde la ruta (:businessId) y verifica:
 * 1. que el usuario sea miembro de esa empresa con alguno de los roles requeridos;
 * 2. que la suscripción permita la operación (solo lectura si está suspendida/cancelada);
 * 3. que el plan incluya la función exigida con @RequiresFeature.
 * Debe ir después de JwtAuthGuard.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly subscriptions: SubscriptionsService,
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

    const targets = [ctx.getHandler(), ctx.getClass()];
    const required = this.reflector.getAllAndOverride<MemberRole[]>(
      ROLES_KEY,
      targets,
    );
    if (required?.length && !required.includes(membership.role)) {
      throw new ForbiddenException('Permisos insuficientes');
    }

    const subscription = await this.subscriptions.current(businessId);
    const allowReadOnly = this.reflector.getAllAndOverride<boolean>(
      ALLOW_READ_ONLY_KEY,
      targets,
    );
    if (
      isReadOnly(subscription.status) &&
      !SAFE_METHODS.has(req.method) &&
      !allowReadOnly
    ) {
      throw new PaymentRequiredException(
        subscription.status === 'suspended'
          ? 'Tu suscripción está suspendida por falta de pago. Podés consultar tus datos, pero para hacer cambios tenés que regularizarla.'
          : 'Tu suscripción está cancelada. Podés consultar tus datos, pero para hacer cambios tenés que reactivarla.',
      );
    }

    const feature = this.reflector.getAllAndOverride<PlanFeatureCode>(
      FEATURE_KEY,
      targets,
    );
    if (feature && !hasFeature(subscription, feature)) {
      throw new ForbiddenException(
        `Tu plan ${subscription.plan.name} no incluye esta función. Mejorá tu plan para usarla.`,
      );
    }

    req.tenant = { businessId, role: membership.role };
    return true;
  }
}
