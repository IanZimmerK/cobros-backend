import { BadRequestException } from '@nestjs/common';
import { CatalogService } from './catalog.service';

function setup() {
  const prisma = {
    service: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'service',
        priceCents: 10000,
        depositCents: 3000,
      }),
      create: jest.fn().mockResolvedValue({ id: 'service' }),
      update: jest.fn().mockResolvedValue({ id: 'service' }),
    },
  };
  return { prisma, service: new CatalogService(prisma as never, {} as never) };
}

describe('Seña por servicio', () => {
  it('rechaza una seña mayor al precio al crear', async () => {
    const { service, prisma } = setup();
    await expect(
      service.createService('business', {
        name: 'Cancha',
        durationMinutes: 60,
        priceCents: 10000,
        depositCents: 10001,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.service.create).not.toHaveBeenCalled();
  });
  it('valida el precio anterior cuando solo se modifica la seña', async () => {
    const { service, prisma } = setup();
    await expect(
      service.updateService('business', 'service', { depositCents: 10001 }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.service.update).not.toHaveBeenCalled();
  });
  it('valida la seña anterior cuando se baja el precio', async () => {
    const { service } = setup();
    await expect(
      service.updateService('business', 'service', { priceCents: 2000 }),
    ).rejects.toThrow(BadRequestException);
  });
  it('permite servicios sin seña y con seña igual al precio', async () => {
    const { service, prisma } = setup();
    await service.createService('business', {
      name: 'Corte',
      durationMinutes: 30,
      priceCents: 10000,
      depositCents: 0,
    });
    await service.updateService('business', 'service', { depositCents: 10000 });
    expect(prisma.service.create).toHaveBeenCalledTimes(1);
    expect(prisma.service.update).toHaveBeenCalledTimes(1);
  });
});
