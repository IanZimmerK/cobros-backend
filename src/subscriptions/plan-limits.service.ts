import { ForbiddenException, Injectable } from '@nestjs/common';
import { SubscriptionPlan } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type LimitedEntity = 'branch' | 'staff' | 'resource' | 'member';

export type Usage = Record<LimitedEntity, number>;

const LABELS: Record<LimitedEntity, string> = {
  branch: 'sucursales',
  staff: 'profesionales',
  resource: 'recursos',
  member: 'usuarios del equipo',
};

type Limits = Pick<
  SubscriptionPlan,
  'maxBranches' | 'maxStaff' | 'maxResources' | 'maxMembers'
>;

export const limitOf = (plan: Limits, entity: LimitedEntity) =>
  ({
    branch: plan.maxBranches,
    staff: plan.maxStaff,
    resource: plan.maxResources,
    member: plan.maxMembers,
  })[entity];

/** Entidades cuyo uso actual excede los cupos del plan (para validar un cambio a un plan menor). */
export function exceededLimits(usage: Usage, plan: Limits) {
  return (Object.keys(usage) as LimitedEntity[])
    .filter((e) => usage[e] > limitOf(plan, e))
    .map((e) => ({
      entity: e,
      label: LABELS[e],
      used: usage[e],
      limit: limitOf(plan, e),
    }));
}

@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Uso actual de cada cupo. Los usuarios cuentan las invitaciones pendientes vigentes. */
  async usage(businessId: string): Promise<Usage> {
    const where = { businessId, active: true };
    const [branch, staff, resource, members, invitations] = await Promise.all([
      this.prisma.branch.count({ where }),
      this.prisma.staff.count({ where }),
      this.prisma.resource.count({ where }),
      this.prisma.membership.count({ where: { businessId } }),
      this.prisma.invitation.count({
        where: { businessId, acceptedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    return { branch, staff, resource, member: members + invitations };
  }

  /** Lanza si el plan no tiene cupo para otra entidad de este tipo. */
  async assertCanCreate(businessId: string, entity: LimitedEntity) {
    const sub = await this.prisma.businessSubscription.findUniqueOrThrow({
      where: { businessId },
      include: { plan: true },
    });
    const used = (await this.usage(businessId))[entity];
    const max = limitOf(sub.plan, entity);
    if (used >= max) {
      throw new ForbiddenException(
        `Tu plan ${sub.plan.name} permite hasta ${max} ${LABELS[entity]}. Mejorá tu plan para agregar más.`,
      );
    }
  }
}
