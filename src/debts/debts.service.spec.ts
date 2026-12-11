import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DebtsService, todayIn } from './debts.service';

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('DebtsService.create', () => {
  let prisma: {
    business: { findUniqueOrThrow: jest.Mock };
    customer: { findFirst: jest.Mock };
    debt: { findMany: jest.Mock; create: jest.Mock };
  };
  let service: DebtsService;

  beforeEach(() => {
    prisma = {
      business: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ timezone: 'America/Argentina/Buenos_Aires' }),
      },
      customer: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'c1', paymentTermDays: 30 }),
      },
      debt: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(({ data }) => Promise.resolve({ id: 'd1', ...data })),
      },
    };
    service = new DebtsService(prisma as never, {} as never);
  });

  const dto = {
    customerId: 'c1',
    concept: 'Mercadería',
    amountCents: 5_000_000,
  };

  it('pide un monto con centavos que no usa otra deuda abierta', async () => {
    prisma.debt.findMany.mockResolvedValue([{ expectedCents: 5_000_001 }]);
    const debt = await service.create('b1', 'u1', dto);
    expect(debt.expectedCents).toBe(5_000_002);
    expect(debt.amountCents).toBe(5_000_000);
  });

  it('calcula el vencimiento con el plazo habitual del cliente', async () => {
    const debt = await service.create('b1', 'u1', {
      ...dto,
      issuedAt: '2026-12-01',
    });
    expect(debt.dueDate.toISOString().slice(0, 10)).toBe('2026-12-31');
  });

  it('reintenta con otro monto si una alta simultánea tomó el mismo', async () => {
    prisma.debt.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ expectedCents: 5_000_001 }]);
    prisma.debt.create
      .mockRejectedValueOnce(uniqueViolation())
      .mockImplementationOnce(({ data }) => Promise.resolve(data));
    const debt = await service.create('b1', 'u1', dto);
    expect(debt.expectedCents).toBe(5_000_002);
    expect(prisma.debt.create).toHaveBeenCalledTimes(2);
  });

  it('rechaza un cliente de otro negocio', async () => {
    prisma.customer.findFirst.mockResolvedValue(null);
    await expect(service.create('b1', 'u1', dto)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rechaza un vencimiento anterior a la emisión', async () => {
    await expect(
      service.create('b1', 'u1', {
        ...dto,
        issuedAt: '2026-12-10',
        dueDate: '2026-12-01',
      }),
    ).rejects.toThrow('anterior a la emisión');
  });

  it('avisa si no quedan montos únicos para ese importe', async () => {
    prisma.debt.findMany.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => ({ expectedCents: 5_000_000 + i })),
    );
    await expect(service.create('b1', 'u1', dto)).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('todayIn', () => {
  it('usa la fecha del negocio, no la UTC', () => {
    // 01:30 UTC del 10/12 son las 22:30 del 9/12 en Buenos Aires.
    const now = new Date('2026-12-10T01:30:00Z');
    expect(todayIn('America/Argentina/Buenos_Aires', now).toISOString()).toBe(
      '2026-12-09T00:00:00.000Z',
    );
  });
});
