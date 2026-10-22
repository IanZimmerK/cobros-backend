import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';

function setup() {
  const provider = {
    name: 'fake',
    parseWebhook: jest.fn().mockReturnValue({
      eventKey: 'evt1',
      topic: 'payment',
      resourceId: 'pay1',
    }),
    getPayment: jest.fn().mockResolvedValue({
      id: 'pay1',
      subscriptionId: 'otro',
      status: 'pending',
    }),
    getSubscription: jest.fn(),
  };
  const prisma = {
    webhookEvent: {
      create: jest
        .fn()
        .mockResolvedValue({ id: 'w1', topic: 'payment', resourceId: 'pay1' }),
      findUniqueOrThrow: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    subscriptionCheckout: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const service = new BillingService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    provider as never,
  );
  const req = { headers: {}, query: {}, body: {} };
  return { service, prisma, provider, req };
}

const duplicateError = () =>
  new Prisma.PrismaClientKnownRequestError('unique', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('BillingService.ingestWebhook', () => {
  it('rechaza un proveedor que no es el configurado', async () => {
    const { service, req } = setup();
    await expect(service.ingestWebhook('mercadopago', req)).rejects.toThrow(
      'Not Found',
    );
  });

  it('un evento ya procesado se responde como duplicado sin reprocesar', async () => {
    const { service, prisma, provider, req } = setup();
    prisma.webhookEvent.create.mockRejectedValue(duplicateError());
    prisma.webhookEvent.findUniqueOrThrow.mockResolvedValue({
      id: 'w1',
      status: 'PROCESSED',
    });
    await expect(service.ingestWebhook('fake', req)).resolves.toBe('duplicate');
    expect(provider.getPayment).not.toHaveBeenCalled();
  });

  it('un evento que había fallado se reprocesa al llegar de nuevo', async () => {
    const { service, prisma, provider, req } = setup();
    prisma.webhookEvent.create.mockRejectedValue(duplicateError());
    prisma.webhookEvent.findUniqueOrThrow.mockResolvedValue({
      id: 'w1',
      status: 'FAILED',
      topic: 'payment',
      resourceId: 'pay1',
    });
    await expect(service.ingestWebhook('fake', req)).resolves.toBe('ignored'); // pago pendiente
    expect(provider.getPayment).toHaveBeenCalledWith('pay1');
  });

  it('si el procesamiento falla queda FAILED y se propaga el error (el proveedor reintenta)', async () => {
    const { service, prisma, provider, req } = setup();
    provider.getPayment.mockRejectedValue(new Error('timeout del proveedor'));
    await expect(service.ingestWebhook('fake', req)).rejects.toThrow('timeout');
    expect(prisma.webhookEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'w1' } }),
    );
    const [[{ data }]] = prisma.webhookEvent.update.mock.calls as [
      [{ data: { status: string; lastError: string } }],
    ];
    expect(data).toMatchObject({
      status: 'FAILED',
      lastError: 'timeout del proveedor',
    });
  });

  it('los fallidos se reintentan hasta 5 veces', async () => {
    const { service, prisma } = setup();
    prisma.webhookEvent.findMany.mockResolvedValue([]);
    await service.retryFailedWebhooks();
    expect(prisma.webhookEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'FAILED', attempts: { lt: 5 } },
      }),
    );
  });
});
