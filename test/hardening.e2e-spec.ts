import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, localDay, startApp, TestBusiness } from './app';

describe('Robustez para el piloto', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let business: TestBusiness;
  let other: TestBusiness;
  let branchId: string;
  let productId: string;
  const customer = {
    firstName: 'Prueba',
    lastName: 'Piloto',
    email: 'hardening@e2e.test',
    phone: '1155551234',
  };
  const placed: string[] = [];

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    business = await createBusiness(http);
    other = await createBusiness(http);
    branchId = (
      await db.branch.findFirstOrThrow({ where: { businessId: business.id } })
    ).id;
    const product = await db.product.create({
      data: {
        businessId: business.id,
        name: 'Producto piloto',
        priceCents: 10000,
        onlineAvailable: true,
      },
    });
    productId = product.id;
    await db.productStock.create({
      data: { productId, branchId, quantity: 100 },
    });
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  it('rechaza contraseñas que bcrypt truncaría y nombres vacíos', async () => {
    for (const patch of [{ password: '😀'.repeat(19) }, { firstName: '   ' }]) {
      const response = await http()
        .post('/api/auth/register')
        .send({
          email: `invalid-${Date.now()}@e2e.test`,
          password: 'password123',
          firstName: 'Nombre',
          lastName: 'Apellido',
          businessName: 'Empresa',
          ...patch,
        });
      expect(response.status).toBe(400);
    }
  });

  it('rechaza objetos de cliente ausentes antes de llamar al servicio', async () => {
    const order = await http()
      .post(`/api/public/businesses/${business.slug}/orders`)
      .send({ items: [{ productId, quantity: 1 }], paymentMode: 'IN_STORE' });
    expect(order.status).toBe(400);
    const arrayCustomer = await http()
      .post(`/api/public/businesses/${business.slug}/orders`)
      .send({
        customer: [],
        items: [{ productId, quantity: 1 }],
        paymentMode: 'IN_STORE',
      });
    expect(arrayCustomer.status).toBe(400);
    const booking = await http()
      .post(`/api/public/businesses/${business.slug}/bookings`)
      .send({
        serviceId: business.serviceId,
        staffId: business.staffId,
        startsAt: new Date().toISOString(),
      });
    expect(booking.status).toBe(400);
  });

  it('rechaza importes que no caben en las columnas integer', async () => {
    const response = await http()
      .post(`${business.base}/inventory/products`)
      .set(business.auth)
      .send({ name: 'Fuera de rango', priceCents: 2_147_483_648 });
    expect(response.status).toBe(400);
    const service = await http()
      .post(`${business.base}/services`)
      .set(business.auth)
      .send({
        name: 'Fuera de rango',
        durationMinutes: 60,
        priceCents: 2_147_483_648,
      });
    expect(service.status).toBe(400);
  });

  it('rechaza contenido que declara ser imagen sin una firma de imagen válida', async () => {
    const response = await http()
      .post(`${business.base}/media`)
      .set(business.auth)
      .send({
        dataUrl: `data:image/png;base64,${Buffer.from('<html>fake</html>').toString('base64')}`,
      });
    expect(response.status).toBe(400);
    expect(
      await db.mediaAsset.count({ where: { businessId: business.id } }),
    ).toBe(0);
  });

  it('rechaza productos repetidos en un pedido', async () => {
    const response = await http()
      .post(`/api/public/businesses/${business.slug}/orders`)
      .send({
        customer,
        items: [
          { productId, quantity: 60 },
          { productId, quantity: 60 },
        ],
        paymentMode: 'IN_STORE',
      });
    expect(response.status).toBe(400);
  });

  it('asigna números distintos cuando llegan pedidos simultáneos', async () => {
    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        http()
          .post(`/api/public/businesses/${business.slug}/orders`)
          .send({
            customer,
            items: [{ productId, quantity: 1 }],
            paymentMode: 'IN_STORE',
          }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([
      201, 201, 201, 201,
    ]);
    expect(
      new Set(
        responses.map(
          (response) => (response.body as { number: number }).number,
        ),
      ).size,
    ).toBe(4);
    const rows = await db.order.findMany({
      where: { businessId: business.id },
      orderBy: { number: 'asc' },
    });
    placed.push(...rows.map((row) => row.id));
  });

  it('dos cobros simultáneos generan un solo movimiento', async () => {
    const responses = await Promise.all(
      [1, 2].map(() =>
        http()
          .post(`${business.base}/orders/${placed[0]}/pay`)
          .set(business.auth)
          .send({ method: 'CARD' }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(
      await db.cashMovement.count({
        where: { orderId: placed[0], type: 'INCOME' },
      }),
    ).toBe(1);
  });

  it('no permite entregar usando la sucursal de otra empresa', async () => {
    const foreignBranch = await db.branch.findFirstOrThrow({
      where: { businessId: other.id },
    });
    const response = await http()
      .post(`${business.base}/orders/${placed[0]}/deliver`)
      .set(business.auth)
      .send({ branchId: foreignBranch.id });
    expect(response.status).toBe(404);
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: placed[0] } })).status,
    ).toBe('PAID');
  });

  it('dos entregas simultáneas descuentan stock una sola vez', async () => {
    const responses = await Promise.all(
      [1, 2].map(() =>
        http()
          .post(`${business.base}/orders/${placed[0]}/deliver`)
          .set(business.auth)
          .send({ branchId }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(
      (
        await db.productStock.findUniqueOrThrow({
          where: { productId_branchId: { productId, branchId } },
        })
      ).quantity,
    ).toBe(99);
    expect(
      await db.inventoryMovement.count({
        where: { businessId: business.id, productId, type: 'SALE' },
      }),
    ).toBe(1);
  });

  it('dos cierres simultáneos de una cuenta no duplican cobro ni consumo', async () => {
    const slots = await http()
      .get(
        `${business.base}/availability?serviceId=${business.serviceId}&staffId=${business.staffId}&date=${localDay(3)}`,
      )
      .set(business.auth);
    const booking = await http()
      .post(`${business.base}/bookings`)
      .set(business.auth)
      .send({
        serviceId: business.serviceId,
        staffId: business.staffId,
        startsAt: slots.body.slots[0],
        customer: { firstName: 'Cliente', lastName: 'Piloto' },
      });
    expect(booking.status).toBe(201);
    const base = `${business.base}/bookings/${booking.body.id}`;
    const invalid = await http()
      .post(`${base}/items`)
      .set(business.auth)
      .send({ productId, serviceId: business.serviceId, quantity: 1 });
    expect(invalid.status).toBe(400);
    expect(
      (
        await http()
          .post(`${base}/items`)
          .set(business.auth)
          .send({ productId, quantity: 1 })
      ).status,
    ).toBe(201);
    const responses = await Promise.all(
      [1, 2].map(() =>
        http()
          .post(`${base}/checkout`)
          .set(business.auth)
          .send({ method: 'CARD' }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(
      await db.cashMovement.count({
        where: { bookingId: booking.body.id, type: 'INCOME' },
      }),
    ).toBe(1);
    expect(
      (
        await db.productStock.findUniqueOrThrow({
          where: { productId_branchId: { productId, branchId } },
        })
      ).quantity,
    ).toBe(98);
  });
});
