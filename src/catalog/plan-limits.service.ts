import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type LimitedEntity = 'branch' | 'staff' | 'resource';

const BLOCKED = new Set(['suspended', 'canceled']);

@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Lanza si la suscripción no permite crear otra entidad de este tipo. */
  async assertCanCreate(businessId: string, entity: LimitedEntity) {
    const sub = await this.prisma.businessSubscription.findUnique({
      where: { businessId },
      include: { plan: true },
    });
    if (!sub || BLOCKED.has(sub.status)) {
      throw new ForbiddenException('La suscripción no está activa');
    }
    const [count, max] = await this.countAndMax(businessId, entity, sub.plan);
    if (count >= max) {
      throw new ForbiddenException(
        `Tu plan ${sub.plan.name} permite hasta ${max} (${entity}). Mejorá tu plan para agregar más.`,
      );
    }
  }

  private countAndMax(
    businessId: string,
    entity: LimitedEntity,
    plan: { maxBranches: number; maxStaff: number; maxResources: number },
  ): Promise<[number, number]> {
    const where = { businessId, active: true };
    switch (entity) {
      case 'branch':
        return this.prisma.branch
          .count({ where })
          .then((c) => [c, plan.maxBranches]);
      case 'staff':
        return this.prisma.staff
          .count({ where })
          .then((c) => [c, plan.maxStaff]);
      case 'resource':
        return this.prisma.resource
          .count({ where })
          .then((c) => [c, plan.maxResources]);
    }
  }
}
