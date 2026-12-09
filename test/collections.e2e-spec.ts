import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, startApp, TestBusiness } from './app';

describe('Cobros de Mercado Pago y conciliación', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;
  let customerId: string;
  const account = `cuenta-${Date.now()}`;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http, 'business');
    // Conecta Mercado Pago simulado.
    const start = await http()
      .post(`${a.base}/integrations/mercadopago/connect`)
      .set(a.auth)
      .expect(201);
    const url = new URL(start.body.authorizationUrl as string);
    const auth = await http()
      .post('/api/dev/payments/oauth/authorize')
      .send({
        state: url.searchParams.get('state'),
        redirectUri: url.searchParams.get('redirect_uri'),
        account,
      });
    const callback = new URL(auth.body.redirectUrl as string);
    await http().get(`${callback.pathname}${callback.search}`);
    customerId = (
      await http()
        .post(`${a.base}/customers`)
        .set(a.auth)
        .send({ firstName: 'Almacén Don José', taxId: '20123456786' })
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const newDebt = async (amountCents: number, concept = 'Pedido') =>
    (
      await http()
        .post(`${a.base}/debts`)
        .set(a.auth)
        .send({ customerId, concept, amountCents })
        .expect(201)
    ).body as { id: string; expectedCents: number };
  const transfer = (body: Record<string, unknown>) =>
    http()
      .post(`/api/dev/payments/accounts/${account}/transfers`)
      .send(body)
      .expect(200);
  const debt = (id: string) => db.debt.findUniqueOrThrow({ where: { id } });
  const payment = (providerPaymentId: string) =>
    db.payment.findFirstOrThrow({
      where: { businessId: a.id, providerPaymentId },
    });

  it('una transferencia por el monto exacto se imputa sola', async () => {
    const d = await newDebt(5_000_000);
    const t = await transfer({ amountCents: d.expectedCents });
    expect(t.body.result).toBe('processed');
    expect(await debt(d.id)).toMatchObject({
      status: 'PAID',
      paidCents: d.expectedCents,
    });
    const p = await payment(t.body.paymentId);
    expect(p).toMatchObject({ matchStatus: 'MATCHED', customerId });
    const alloc = await db.allocation.findFirstOrThrow({
      where: { paymentId: p.id },
    });
    expect(alloc.method).toBe('EXACT_AMOUNT');
  });

  it('un pago redondeado queda por revisar con la deuda sugerida', async () => {
    const d = await newDebt(3_000_000, 'Huevos');
    const t = await transfer({ amountCents: 3_000_000 });
    const p = await payment(t.body.paymentId);
    expect(p.matchStatus).toBe('UNMATCHED');

    const inbox = await http()
      .get(`${a.base}/payments?status=UNMATCHED`)
      .set(a.auth)
      .expect(200);
    expect(inbox.body.map((x: { id: string }) => x.id)).toContain(p.id);

    const detail = await http()
      .get(`${a.base}/payments/${p.id}`)
      .set(a.auth)
      .expect(200);
    expect(detail.body.suggestions[0]).toMatchObject({
      debtIds: [d.id],
      reason: 'rounded',
    });

    // Se imputa a mano: la deuda queda con saldo de centavos.
    await http()
      .post(`${a.base}/payments/${p.id}/allocate`)
      .set(a.auth)
      .send({ items: [{ debtId: d.id, amountCents: 3_000_000 }] })
      .expect(200);
    expect(await debt(d.id)).toMatchObject({
      status: 'PARTIAL',
      paidCents: 3_000_000,
    });
    expect((await payment(t.body.paymentId)).matchStatus).toBe('MATCHED');

    // No se puede imputar dos veces el mismo pago.
    await http()
      .post(`${a.base}/payments/${p.id}/allocate`)
      .set(a.auth)
      .send({ items: [{ debtId: d.id, amountCents: 1 }] })
      .expect(409);

    // Deshacer la imputación devuelve el saldo.
    const alloc = await db.allocation.findFirstOrThrow({
      where: { paymentId: p.id },
    });
    await http()
      .post(`${a.base}/payments/allocations/${alloc.id}/reverse`)
      .set(a.auth)
      .expect(200);
    expect(await debt(d.id)).toMatchObject({ status: 'OPEN', paidCents: 0 });
    expect((await payment(t.body.paymentId)).matchStatus).toBe('UNMATCHED');
  });

  it('un aviso repetido no duplica el pago', async () => {
    const t = await transfer({ amountCents: 1_234_500 });
    await http()
      .post(`${a.base}/integrations/mercadopago/sync`)
      .set(a.auth)
      .expect(200);
    expect(
      await db.payment.count({
        where: { businessId: a.id, providerPaymentId: t.body.paymentId },
      }),
    ).toBe(1);
  });

  it('una venta por Point sin deuda que coincida se ignora', async () => {
    const t = await transfer({ amountCents: 777_700, channel: 'POINT' });
    expect((await payment(t.body.paymentId)).matchStatus).toBe('IGNORED');
  });

  it('un pago en efectivo cancela la deuda indicada', async () => {
    const d = await newDebt(100_000, 'Efectivo');
    const res = await http()
      .post(`${a.base}/payments`)
      .set(a.auth)
      .send({
        amountCents: d.expectedCents,
        customerId,
        notes: 'Pagó en el reparto',
        allocations: [{ debtId: d.id, amountCents: d.expectedCents }],
      })
      .expect(201);
    expect(res.body).toMatchObject({
      source: 'MANUAL',
      matchStatus: 'MATCHED',
    });
    expect((await debt(d.id)).status).toBe('PAID');
  });

  it('otro negocio no ve ni imputa los pagos', async () => {
    const b = await createBusiness(http);
    const p = await db.payment.findFirstOrThrow({
      where: { businessId: a.id },
    });
    await http().get(`${b.base}/payments/${p.id}`).set(b.auth).expect(404);
    expect((await http().get(`${b.base}/payments`).set(b.auth)).body).toEqual(
      [],
    );
  });
});
