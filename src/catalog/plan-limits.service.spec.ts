import { ForbiddenException } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';

describe('PlanLimitsService', () => {
  const plan = {
    name: 'Starter',
    maxBranches: 1,
    maxStaff: 2,
    maxResources: 3,
  };
  const prisma = {
    businessSubscription: { findUnique: jest.fn() },
    branch: { count: jest.fn() },
    staff: { count: jest.fn() },
    resource: { count: jest.fn() },
  };
  const service = new PlanLimitsService(prisma as never);

  it('bloquea cuando se alcanza el cupo del plan', async () => {
    prisma.businessSubscription.findUnique.mockResolvedValue({
      status: 'active',
      plan,
    });
    prisma.staff.count.mockResolvedValue(2);
    await expect(service.assertCanCreate('b1', 'staff')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('permite crear debajo del cupo', async () => {
    prisma.businessSubscription.findUnique.mockResolvedValue({
      status: 'trialing',
      plan,
    });
    prisma.resource.count.mockResolvedValue(1);
    await expect(
      service.assertCanCreate('b1', 'resource'),
    ).resolves.toBeUndefined();
  });

  it('bloquea si la suscripción está suspendida', async () => {
    prisma.businessSubscription.findUnique.mockResolvedValue({
      status: 'suspended',
      plan,
    });
    await expect(service.assertCanCreate('b1', 'branch')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
