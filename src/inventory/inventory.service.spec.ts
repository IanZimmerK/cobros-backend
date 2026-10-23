import { ConflictException } from '@nestjs/common';
import { InventoryService } from './inventory.service';

function setup(updated: number) {
  const tx = {
    productStock: {
      upsert: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: updated }),
    },
    inventoryMovement: { create: jest.fn() },
  };
  const prisma = {
    product: {
      findFirst: jest.fn().mockResolvedValue({ id: 'p1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    branch: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { service: new InventoryService(prisma as never, {} as never), tx };
}

const dto = { productId: 'p1', branchId: 'b1', note: undefined };

describe('InventoryService.move', () => {
  it('un egreso descuenta solo si alcanza el stock (UPDATE condicional)', async () => {
    const { service, tx } = setup(1);
    await service.move('biz', 'u1', { ...dto, type: 'USE', quantity: 2 });
    expect(tx.productStock.updateMany).toHaveBeenCalledWith({
      where: { productId: 'p1', branchId: 'b1', quantity: { gte: 2 } },
      data: { quantity: { increment: -2 } },
    });
    expect(tx.productStock.upsert).not.toHaveBeenCalled();
  });

  it('si no alcanza responde 409 y no registra el movimiento', async () => {
    const { service, tx } = setup(0);
    await expect(
      service.move('biz', 'u1', { ...dto, type: 'ADJUSTMENT', quantity: -5 }),
    ).rejects.toThrow(ConflictException);
    expect(tx.inventoryMovement.create).not.toHaveBeenCalled();
  });

  it('un ingreso usa upsert (crea la fila de stock si no existe)', async () => {
    const { service, tx } = setup(1);
    await service.move('biz', 'u1', { ...dto, type: 'PURCHASE', quantity: 10 });
    expect(tx.productStock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { productId: 'p1', branchId: 'b1', quantity: 10 },
      }),
    );
  });
});
