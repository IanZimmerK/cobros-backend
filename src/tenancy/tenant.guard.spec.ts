import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantGuard } from './tenant.guard';

function ctxFor(req: object): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

describe('TenantGuard', () => {
  const findUnique = jest.fn();
  const prisma = { membership: { findUnique } } as never;
  const reflector = { getAllAndOverride: jest.fn() } as unknown as Reflector;
  const guard = new TenantGuard(prisma, reflector);

  beforeEach(() => jest.resetAllMocks());

  it('rechaza a un usuario que no es miembro de la empresa', async () => {
    findUnique.mockResolvedValue(null);
    const req = { user: { sub: 'u1' }, params: { businessId: 'b2' } };
    await expect(guard.canActivate(ctxFor(req))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rechaza cuando el rol no alcanza', async () => {
    findUnique.mockResolvedValue({ role: 'PROFESSIONAL' });
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([
      'OWNER',
      'ADMIN',
    ]);
    const req = { user: { sub: 'u1' }, params: { businessId: 'b1' } };
    await expect(guard.canActivate(ctxFor(req))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('adjunta el tenant cuando el miembro tiene el rol', async () => {
    findUnique.mockResolvedValue({ role: 'ADMIN' });
    (reflector.getAllAndOverride as jest.Mock).mockReturnValue([
      'OWNER',
      'ADMIN',
    ]);
    const req: Record<string, unknown> = {
      user: { sub: 'u1' },
      params: { businessId: 'b1' },
    };
    await expect(guard.canActivate(ctxFor(req))).resolves.toBe(true);
    expect(req.tenant).toEqual({ businessId: 'b1', role: 'ADMIN' });
  });
});
