import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CashService } from '../cash/cash.service';
import { assertMoneyRange } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateProductDto,
  SaleDto,
  StockMoveDto,
  UpdateProductDto,
} from './dto/inventory.dto';

/** No alcanza el stock de la sucursal para un egreso. */
class InsufficientStockError extends Error {}

/** Falta stock: por el UPDATE condicional o por la check constraint (última barrera). */
function isNegativeStock(e: unknown) {
  return (
    e instanceof InsufficientStockError ||
    ((e instanceof Prisma.PrismaClientKnownRequestError ||
      e instanceof Prisma.PrismaClientUnknownRequestError) &&
      e.message.includes('product_stock_non_negative'))
  );
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashService,
  ) {}

  async listProducts(
    businessId: string,
    opts: { q?: string; lowStock?: boolean },
  ) {
    const q = opts.q?.trim();
    const [products, branches] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          businessId,
          ...(q && {
            OR: [
              { name: { contains: q, mode: Prisma.QueryMode.insensitive } },
              { sku: { contains: q, mode: Prisma.QueryMode.insensitive } },
            ],
          }),
        },
        include: { stock: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.branch.findMany({
        where: { businessId, active: true },
        select: { id: true, name: true },
      }),
    ]);
    const rows = products.map((p) => {
      const byBranch = branches.map((b) => ({
        branchId: b.id,
        branch: b.name,
        quantity: p.stock.find((s) => s.branchId === b.id)?.quantity ?? 0,
      }));
      return {
        ...p,
        // Reemplaza las filas crudas por el stock de cada sucursal (con 0 si no hay fila).
        stock: byBranch,
        totalStock: byBranch.reduce((t, s) => t + s.quantity, 0),
        // Bajo stock si alguna sucursal llegó al mínimo.
        lowStock: p.active && byBranch.some((s) => s.quantity <= p.minStock),
      };
    });
    return opts.lowStock ? rows.filter((r) => r.lowStock) : rows;
  }

  async createProduct(businessId: string, dto: CreateProductDto) {
    return this.guardSku(() =>
      this.prisma.product.create({ data: { ...dto, businessId } }),
    );
  }

  async updateProduct(businessId: string, id: string, dto: UpdateProductDto) {
    await this.findProduct(businessId, id);
    return this.guardSku(() =>
      this.prisma.product.update({ where: { id }, data: dto }),
    );
  }

  movements(businessId: string, productId: string) {
    return this.prisma.inventoryMovement.findMany({
      where: { businessId, productId },
      include: { branch: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Ingreso de mercadería, ajuste por conteo o consumo interno. */
  async move(businessId: string, userId: string, dto: StockMoveDto) {
    await this.findProduct(businessId, dto.productId);
    await this.assertBranch(businessId, dto.branchId);
    if (dto.type !== 'ADJUSTMENT' && dto.quantity < 0) {
      throw new BadRequestException('La cantidad debe ser positiva');
    }
    const delta = dto.type === 'USE' ? -dto.quantity : dto.quantity;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.applyDelta(tx, dto.productId, dto.branchId, delta);
        await tx.inventoryMovement.create({
          data: {
            businessId,
            productId: dto.productId,
            branchId: dto.branchId,
            type: dto.type,
            quantity: delta,
            note: dto.note,
            createdById: userId,
          },
        });
      });
    } catch (e) {
      if (isNegativeStock(e))
        throw new ConflictException('No hay stock suficiente en esa sucursal');
      throw e;
    }
    return (await this.listProducts(businessId, {})).find(
      (p) => p.id === dto.productId,
    );
  }

  /**
   * Venta de productos: descuenta stock y registra el cobro (caja o cuenta
   * corriente) en una sola transacción. Si falta stock de algún producto, no se
   * registra nada.
   */
  async sell(businessId: string, userId: string, dto: SaleDto) {
    await this.assertBranch(businessId, dto.branchId);
    if (dto.onAccount && !dto.customerId) {
      throw new BadRequestException('Elegí el cliente para vender a cuenta');
    }
    if (dto.customerId) {
      const found = await this.prisma.customer.count({
        where: { id: dto.customerId, businessId },
      });
      if (!found) throw new NotFoundException('Cliente inexistente');
    }
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, businessId, active: true },
    });
    if (products.length !== ids.length)
      throw new NotFoundException('Producto inexistente o inactivo');
    const byId = new Map(products.map((p) => [p.id, p]));

    const totalCents = dto.items.reduce(
      (t, i) => t + byId.get(i.productId)!.priceCents * i.quantity,
      0,
    );
    assertMoneyRange(totalCents);
    const concept =
      `Venta: ${dto.items.map((i) => `${i.quantity} × ${byId.get(i.productId)!.name}`).join(', ')}`.slice(
        0,
        160,
      );

    try {
      return await this.prisma.$transaction(async (tx) => {
        let cashMovementId: string | null = null;
        if (dto.onAccount) {
          await tx.customerAccountEntry.create({
            data: {
              businessId,
              customerId: dto.customerId!,
              amountCents: totalCents,
              description: concept,
              createdById: userId,
            },
          });
        } else {
          const movement = await this.cash.record(tx, businessId, userId, {
            type: 'INCOME',
            method: dto.method ?? 'CASH',
            amountCents: totalCents,
            concept,
            customerId: dto.customerId,
          });
          cashMovementId = movement.id;
        }
        for (const item of dto.items) {
          await this.applyDelta(
            tx,
            item.productId,
            dto.branchId,
            -item.quantity,
          );
          await tx.inventoryMovement.create({
            data: {
              businessId,
              productId: item.productId,
              branchId: dto.branchId,
              type: 'SALE',
              quantity: -item.quantity,
              unitPriceCents: byId.get(item.productId)!.priceCents,
              cashMovementId,
              customerId: dto.customerId,
              createdById: userId,
            },
          });
        }
        return { totalCents, cashMovementId, onAccount: !!dto.onAccount };
      });
    } catch (e) {
      if (isNegativeStock(e))
        throw new ConflictException(
          'No hay stock suficiente para completar la venta',
        );
      throw e;
    }
  }

  /**
   * Descuenta stock por una venta hecha fuera del inventario (cuenta de un turno
   * o pedido del catálogo) dentro de la transacción de quien vende.
   */
  async consume(
    tx: Prisma.TransactionClient,
    sale: {
      businessId: string;
      branchId: string;
      productId: string;
      productName: string;
      quantity: number;
      unitPriceCents: number;
      cashMovementId?: string | null;
      customerId?: string | null;
      userId?: string | null;
      note?: string;
    },
  ) {
    const [product, branch] = await Promise.all([
      tx.product.count({
        where: { id: sale.productId, businessId: sale.businessId },
      }),
      tx.branch.count({
        where: { id: sale.branchId, businessId: sale.businessId, active: true },
      }),
    ]);
    if (!product || !branch)
      throw new NotFoundException('Producto o sucursal inexistente');
    try {
      await this.applyDelta(tx, sale.productId, sale.branchId, -sale.quantity);
    } catch (e) {
      if (isNegativeStock(e))
        throw new ConflictException(
          `No hay stock suficiente de ${sale.productName}`,
        );
      throw e;
    }
    await tx.inventoryMovement.create({
      data: {
        businessId: sale.businessId,
        productId: sale.productId,
        branchId: sale.branchId,
        type: 'SALE',
        quantity: -sale.quantity,
        unitPriceCents: sale.unitPriceCents,
        cashMovementId: sale.cashMovementId ?? null,
        customerId: sale.customerId ?? null,
        createdById: sale.userId ?? null,
        note: sale.note,
      },
    });
  }

  /**
   * Suma o resta stock de forma atómica. Los ingresos usan upsert; los egresos
   * un UPDATE condicional (solo si alcanza), porque Postgres evalúa la check
   * constraint sobre la fila que intentaría insertar aunque haya conflicto.
   */
  private async applyDelta(
    tx: Prisma.TransactionClient,
    productId: string,
    branchId: string,
    delta: number,
  ) {
    if (delta >= 0) {
      await tx.productStock.upsert({
        where: { productId_branchId: { productId, branchId } },
        update: { quantity: { increment: delta } },
        create: { productId, branchId, quantity: delta },
      });
      return;
    }
    const { count } = await tx.productStock.updateMany({
      where: { productId, branchId, quantity: { gte: -delta } },
      data: { quantity: { increment: delta } },
    });
    if (!count) throw new InsufficientStockError();
  }

  private async findProduct(businessId: string, id: string) {
    const p = await this.prisma.product.findFirst({
      where: { id, businessId },
    });
    if (!p) throw new NotFoundException('Producto inexistente');
    return p;
  }

  private async assertBranch(businessId: string, branchId: string) {
    const found = await this.prisma.branch.count({
      where: { id: branchId, businessId },
    });
    if (!found) throw new NotFoundException('Sucursal inexistente');
  }

  private async guardSku<T>(write: () => Promise<T>) {
    try {
      return await write();
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException(
          'Ya existe un producto con ese código (SKU)',
        );
      }
      throw e;
    }
  }
}
