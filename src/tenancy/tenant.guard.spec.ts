import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ALLOW_READ_ONLY_KEY,
  FEATURE_KEY,
} from '../subscriptions/subscription-access';
import { PaymentRequiredException } from '../subscriptions/subscriptions.service';
import { ROLES_KEY } from './roles.decorator';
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
  const current = jest.fn();
  const metadata: Record<string, unknown> = {};
  const reflector = {
    getAllAndOverride: (key: string) => metadata[key],
  } as unknown as Reflector;
  const guard = new TenantGuard(
    { membership: { findUnique } } as never,
    reflector,
    { current } as never,
  );
  const request = (method = 'GET') => ({
    method,
    user: { sub: 'u1' },
    params: { businessId: 'b1' },
  });

  beforeEach(() => {
    jest.resetAllMocks();
    for (const k of Object.keys(metadata)) delete metadata[k];
    findUnique.mockResolvedValue({ role: 'ADMIN' });
    current.mockResolvedValue({
      status: 'active',
      plan: { name: 'Pro', features: ['bookings'] },
    });
  });

  it('rechaza a un usuario que no es miembro de la empresa', async () => {
    findUnique.mockResolvedValue(null);
    await expect(guard.canActivate(ctxFor(request()))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rechaza cuando el rol no alcanza', async () => {
    findUnique.mockResolvedValue({ role: 'PROFESSIONAL' });
    metadata[ROLES_KEY] = ['OWNER', 'ADMIN'];
    await expect(guard.canActivate(ctxFor(request()))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('adjunta el tenant cuando el miembro tiene el rol', async () => {
    metadata[ROLES_KEY] = ['OWNER', 'ADMIN'];
    const req: Record<string, unknown> = request();
    await expect(guard.canActivate(ctxFor(req))).resolves.toBe(true);
    expect(req.tenant).toEqual({ businessId: 'b1', role: 'ADMIN' });
  });

  it('con la suscripción suspendida permite leer pero no escribir', async () => {
    current.mockResolvedValue({
      status: 'suspended',
      plan: { name: 'Pro', features: [] },
    });
    await expect(guard.canActivate(ctxFor(request('GET')))).resolves.toBe(true);
    await expect(guard.canActivate(ctxFor(request('POST')))).rejects.toThrow(
      PaymentRequiredException,
    );
  });

  it('las rutas de gestión del plan se permiten aunque esté suspendida', async () => {
    current.mockResolvedValue({
      status: 'canceled',
      plan: { name: 'Pro', features: [] },
    });
    metadata[ALLOW_READ_ONLY_KEY] = true;
    await expect(guard.canActivate(ctxFor(request('POST')))).resolves.toBe(
      true,
    );
  });

  it('en mora (gracia) sigue permitiendo escribir', async () => {
    current.mockResolvedValue({
      status: 'past_due',
      plan: { name: 'Pro', features: [] },
    });
    await expect(guard.canActivate(ctxFor(request('PATCH')))).resolves.toBe(
      true,
    );
  });

  it('exige que el plan incluya la función requerida', async () => {
    metadata[FEATURE_KEY] = 'reports';
    await expect(guard.canActivate(ctxFor(request()))).rejects.toThrow(
      'no incluye esta función',
    );
    metadata[FEATURE_KEY] = 'bookings';
    await expect(guard.canActivate(ctxFor(request()))).resolves.toBe(true);
  });
});
