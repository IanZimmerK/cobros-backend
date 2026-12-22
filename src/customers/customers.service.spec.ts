import { CustomersService } from './customers.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('Panel de clientes', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('usa el mes y los últimos siete días del negocio, incluso al cambiar de año', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T01:30:00Z'));
    const prisma = {
      business: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ timezone: 'America/Argentina/Buenos_Aires' }),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([
          { day: '2026-11-10', cents: 800 },
          { day: '2026-12-24', cents: 500 },
          { day: '2026-12-25', cents: 700 },
          { day: '2026-12-31', cents: 900 },
        ])
        .mockResolvedValueOnce([]),
      debt: {
        findMany: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({
          _count: 1,
          _sum: { expectedCents: 3500, paidCents: 200 },
        }),
      },
      payment: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      receipt: { count: jest.fn().mockResolvedValue(0) },
    };
    const result = await new CustomersService(
      prisma as unknown as PrismaService,
    ).overview('b');
    expect(result.months.map((m) => m.cents)).toEqual([0, 0, 0, 0, 800, 2100]);
    expect(result.week).toBe(1600);
    expect(result.openCents).toBe(3300);
    expect(result.overdueCents).toBe(3300);
  });

  it('rechaza la ficha de otro negocio antes de leer movimientos', async () => {
    const prisma = {
      customer: { findFirst: jest.fn().mockResolvedValue(null) },
      debt: { findMany: jest.fn() },
    };
    const service = new CustomersService(prisma as unknown as PrismaService);
    await expect(service.activity('b', 'c')).rejects.toThrow(
      'Cliente inexistente',
    );
    expect(prisma.customer.findFirst).toHaveBeenCalledWith({
      where: { businessId: 'b', id: 'c' },
    });
    expect(prisma.debt.findMany).not.toHaveBeenCalled();
  });
});
