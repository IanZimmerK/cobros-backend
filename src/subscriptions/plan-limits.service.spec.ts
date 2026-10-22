import { ForbiddenException } from '@nestjs/common';
import { exceededLimits, PlanLimitsService } from './plan-limits.service';

const plan = {
  name: 'Starter',
  maxBranches: 1,
  maxStaff: 2,
  maxResources: 3,
  maxMembers: 2,
};

describe('PlanLimitsService', () => {
  const prisma = {
    businessSubscription: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ plan }),
    },
    branch: { count: jest.fn().mockResolvedValue(1) },
    staff: { count: jest.fn().mockResolvedValue(1) },
    resource: { count: jest.fn().mockResolvedValue(0) },
    membership: { count: jest.fn().mockResolvedValue(1) },
    invitation: { count: jest.fn().mockResolvedValue(0) },
  };
  const service = new PlanLimitsService(prisma as never);

  it('bloquea cuando se alcanza el cupo del plan', async () => {
    await expect(service.assertCanCreate('b1', 'branch')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('permite crear debajo del cupo', async () => {
    await expect(
      service.assertCanCreate('b1', 'staff'),
    ).resolves.toBeUndefined();
  });

  it('las invitaciones pendientes consumen cupo de usuarios', async () => {
    prisma.invitation.count.mockResolvedValueOnce(1);
    await expect(service.assertCanCreate('b1', 'member')).rejects.toThrow(
      'usuarios del equipo',
    );
  });
});

describe('exceededLimits', () => {
  it('lista lo que no entra en el plan destino', () => {
    expect(
      exceededLimits({ branch: 2, staff: 2, resource: 0, member: 3 }, plan),
    ).toEqual([
      { entity: 'branch', label: 'sucursales', used: 2, limit: 1 },
      { entity: 'member', label: 'usuarios del equipo', used: 3, limit: 2 },
    ]);
  });
});
