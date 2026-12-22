import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, startApp, TestBusiness } from './app';

describe('Deudas y monto único', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;
  let customerId: string;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http);
    const customer = await http()
      .post(`${a.base}/customers`)
      .set(a.auth)
      .send({
        firstName: 'Almacén',
        lastName: 'Don José',
        phone: '3624000000',
        taxId: '20-12345678-3',
        paymentTermDays: 15,
      })
      .expect(201);
    customerId = customer.body.id;
    expect(customer.body.taxId).toBe('20123456783');
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const create = (body: Record<string, unknown>, b = a) =>
    http().post(`${b.base}/debts`).set(b.auth).send(body);

  it('dos deudas abiertas por el mismo importe piden montos distintos', async () => {
    const body = { customerId, concept: 'Mercadería', amountCents: 5_000_000 };
    const [x, y] = await Promise.all([create(body), create(body)]);
    expect([x.status, y.status]).toEqual([201, 201]);
    expect(x.body.expectedCents).not.toBe(y.body.expectedCents);
    for (const d of [x.body, y.body]) {
      expect(d.expectedCents % 100).not.toBe(0);
      expect(Math.abs(d.expectedCents - 5_000_000)).toBeLessThan(200);
    }
  });

  it('el vencimiento sale del plazo habitual del cliente', async () => {
    // Fechas relativas a hoy: la deuda no tiene que quedar vencida con el tiempo.
    const day = (offset: number) =>
      new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
    const res = await create({
      customerId,
      concept: 'Pedido',
      amountCents: 123_456,
      issuedAt: day(0),
    }).expect(201);
    expect(res.body.dueDate.slice(0, 10)).toBe(day(15));
    expect(res.body.expectedCents).toBe(123_456);
  });

  it('anular una deuda libera su monto único', async () => {
    const first = await create({
      customerId,
      concept: 'Anulable',
      amountCents: 777_700,
    }).expect(201);
    await http()
      .post(`${a.base}/debts/${first.body.id}/cancel`)
      .set(a.auth)
      .send({ reason: 'Cargada por error' })
      .expect(201);
    const again = await create({
      customerId,
      concept: 'Otra',
      amountCents: 777_700,
    }).expect(201);
    expect(again.body.expectedCents).toBe(first.body.expectedCents);
  });

  it('lista las vencidas y filtra por cliente', async () => {
    await create({
      customerId,
      concept: 'Vieja',
      amountCents: 10_000,
      issuedAt: '2026-01-01',
      dueDate: '2026-01-10',
    }).expect(201);
    const overdue = await http()
      .get(`${a.base}/debts?overdue=true&customerId=${customerId}`)
      .set(a.auth)
      .expect(200);
    expect(overdue.body.map((d: { concept: string }) => d.concept)).toEqual([
      'Vieja',
    ]);
  });

  it('el resumen suma el saldo abierto y el vencido', async () => {
    const res = await http()
      .get(`${a.base}/debts/summary`)
      .set(a.auth)
      .expect(200);
    const open = await db.debt.findMany({
      where: { businessId: a.id, status: { in: ['OPEN', 'PARTIAL'] } },
    });
    expect(res.body.openCount).toBe(open.length);
    expect(res.body.openCents).toBe(
      open.reduce((acc, d) => acc + d.expectedCents - d.paidCents, 0),
    );
    expect(res.body.overdueCount).toBe(1);
    expect(res.body.overdueCents).toBe(10_001);
  });

  it('no deja cargar deudas a clientes de otro negocio', async () => {
    const b = await createBusiness(http);
    await create(
      { customerId, concept: 'Ajena', amountCents: 1_000 },
      b,
    ).expect(404);
    const list = await http().get(`${b.base}/debts`).set(b.auth).expect(200);
    expect(list.body).toEqual([]);
  });
});
