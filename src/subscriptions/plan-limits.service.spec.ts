import { ForbiddenException } from '@nestjs/common';
import { exceededLimits, PlanLimitsService } from './plan-limits.service';

const plan = {
  name: 'Starter',
  maxMembers: 2,
};

describe('PlanLimitsService', () => {
  const prisma = {
    businessSubscription: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ plan }),
    },
    membership: { count: jest.fn().mockResolvedValue(1) },
    invitation: { count: jest.fn().mockResolvedValue(0) },
  };
  const service = new PlanLimitsService(prisma as never);

  it('permite crear debajo del cupo', async () => {
    await expect(
      service.assertCanCreate('b1', 'member'),
    ).resolves.toBeUndefined();
  });

  it('bloquea cuando se alcanza el cupo del plan', async () => {
    prisma.membership.count.mockResolvedValueOnce(2);
    await expect(service.assertCanCreate('b1', 'member')).rejects.toThrow(
      ForbiddenException,
    );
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
    expect(exceededLimits({ member: 3 }, plan)).toEqual([
      { entity: 'member', label: 'usuarios del equipo', used: 3, limit: 2 },
    ]);
  });
});
