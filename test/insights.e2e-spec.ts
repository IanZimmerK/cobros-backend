import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, startApp, TestBusiness } from './app';

describe('Puntaje, proyección, estado de cuenta y cierre de mes', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http, 'business');
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const customer = async (firstName: string) =>
    (
      await http()
        .post(`${a.base}/customers`)
        .set(a.auth)
        .send({ firstName })
        .expect(201)
    ).body.id as string;
  const debt = async (
    customerId: string,
    amountCents: number,
    issuedAt: string,
    dueDate: string,
    concept = 'Pedido',
  ) =>
    (
      await http()
        .post(`${a.base}/debts`)
        .set(a.auth)
        .send({ customerId, concept, amountCents, issuedAt, dueDate })
        .expect(201)
    ).body as { id: string; expectedCents: number };
  const payCash = (
    customerId: string,
    d: { id: string; expectedCents: number },
  ) =>
    http()
      .post(`${a.base}/payments`)
      .set(a.auth)
      .send({
        amountCents: d.expectedCents,
        customerId,
        allocations: [{ debtId: d.id, amountCents: d.expectedCents }],
      })
      .expect(201);

  it('un cliente con una deuda vencida hace más de un mes es moroso; uno sin historial, nuevo', async () => {
    const late = await customer('Moroso SA');
    await debt(late, 100_000, '2026-01-01', '2026-01-10');
    const fresh = await customer('Recién llegado');
    const scores = (
      await http().get(`${a.base}/insights/scores`).set(a.auth).expect(200)
    ).body as { customerId: string; level: string }[];
    expect(scores.find((s) => s.customerId === late)?.level).toBe('moroso');
    const one = await http()
      .get(`${a.base}/customers/${fresh}/score`)
      .set(a.auth)
      .expect(200);
    expect(one.body).toMatchObject({ level: 'nuevo', paidCount: 0 });
  });

  it('la proyección suma lo que vence pronto ponderado por puntaje', async () => {
    const p = await http()
      .get(`${a.base}/insights/projection`)
      .set(a.auth)
      .expect(200);
    expect(p.body.horizons.map((h: { days: number }) => h.days)).toEqual([
      7, 15, 30,
    ]);
    expect(p.body.openCents).toBeGreaterThan(0);
    expect(p.body.horizons[2].cents).toBeLessThanOrEqual(p.body.openCents);
    expect(p.body.openByLevel.moroso).toBeGreaterThan(0);
  });

  it('el estado de cuenta público muestra solo las deudas abiertas del cliente', async () => {
    const c = await customer('Kiosco El Pibe');
    const open = await debt(c, 250_000, '2026-12-01', '2026-12-20', 'Huevos');
    const paid = await debt(c, 100_000, '2026-12-01', '2026-12-20', 'Pollo');
    await payCash(c, paid);
    const link = await http()
      .post(`${a.base}/customers/${c}/statement-link`)
      .set(a.auth)
      .send({})
      .expect(200);
    const token = link.body.token as string;
    expect(link.body.url).toContain(`/estado/${token}`);

    const view = await http()
      .get(`/api/public/statements/${token}`)
      .expect(200);
    expect(view.body.customer).toEqual({ name: 'Kiosco El Pibe' });
    expect(view.body.debts.map((d: { concept: string }) => d.concept)).toEqual([
      'Huevos',
    ]);
    expect(view.body.totalCents).toBe(open.expectedCents);

    // Renovar el link invalida el anterior.
    const renewed = await http()
      .post(`${a.base}/customers/${c}/statement-link`)
      .set(a.auth)
      .send({ renew: true })
      .expect(200);
    await http().get(`/api/public/statements/${token}`).expect(404);
    await http()
      .get(`/api/public/statements/${renewed.body.token}`)
      .expect(200);
  });

  it('dos cierres simultáneos no duplican el saldo del cliente', async () => {
    const id = await customer('Cierre simultáneo');
    await debt(id, 120000, '2026-10-01', '2026-10-01', 'A');
    await debt(id, 150000, '2026-10-12', '2026-10-12', 'B');
    const close = () =>
      http()
        .post(a.base + '/debts/monthly-close')
        .set(a.auth)
        .send({ period: '2026-10', dueDate: '2026-11-10', customerIds: [id] });
    const results = await Promise.all([close(), close()]);
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    const open = await db.debt.findMany({
      where: { customerId: id, status: 'OPEN' },
    });
    expect(open).toHaveLength(1);
    expect(open[0].amountCents).toBe(270000);
  });

  it('el cierre de mes agrupa las deudas del mes de cada cliente en un resumen', async () => {
    const c = await customer('Almacén Mensual');
    await debt(c, 100_000, '2026-11-03', '2026-11-03', 'Entrega 1');
    await debt(c, 200_000, '2026-11-10', '2026-11-10', 'Entrega 2');
    await debt(c, 300_000, '2026-11-24', '2026-11-24', 'Entrega 3');

    const preview = await http()
      .post(`${a.base}/debts/monthly-close`)
      .set(a.auth)
      .send({
        period: '2026-11',
        dueDate: '2026-12-10',
        customerIds: [c],
        dryRun: true,
      })
      .expect(200);
    expect(preview.body.results).toEqual([
      expect.objectContaining({
        customerId: c,
        debts: 3,
        amountCents: 600_000,
      }),
    ]);
    expect(
      await db.debt.count({ where: { customerId: c, status: 'OPEN' } }),
    ).toBe(3);

    const closed = await http()
      .post(`${a.base}/debts/monthly-close`)
      .set(a.auth)
      .send({ period: '2026-11', dueDate: '2026-12-10', customerIds: [c] })
      .expect(200);
    const summaryId = closed.body.results[0].debtId as string;
    const open = await db.debt.findMany({
      where: { customerId: c, status: 'OPEN' },
    });
    expect(open.map((d) => d.id)).toEqual([summaryId]);
    expect(open[0]).toMatchObject({
      source: 'MONTHLY_CLOSE',
      period: '2026-11',
      amountCents: 600_000,
    });
    expect(open[0].concept).toContain('noviembre');
    expect(
      await db.debt.count({ where: { customerId: c, status: 'CANCELED' } }),
    ).toBe(3);
  });
});
