import { randomUUID } from 'node:crypto';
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

  it('valida promesas y aísla gestiones por negocio', async () => {
    const path = '/customers/' + customerId + '/followups';
    const data = { kind: 'promise', note: 'Pago el viernes' };
    await http()
      .post(a.base + path)
      .set(a.auth)
      .send(data)
      .expect(400);
    await http()
      .post(a.base + path)
      .set(a.auth)
      .send({ ...data, promisedOn: '2027-02-30' })
      .expect(400);
    await http()
      .post(a.base + path)
      .set(a.auth)
      .send({ ...data, promisedOn: '2027-02-12' })
      .expect(201);
    const result = await http()
      .get(a.base + path)
      .set(a.auth)
      .expect(200);
    expect(result.body).toMatchObject([
      { metadata: { ...data, promisedOn: '2027-02-12' } },
    ]);
    const other = await createBusiness(http, 'business');
    await http()
      .get(other.base + path)
      .set(other.auth)
      .expect(404);
    await http()
      .post(other.base + path)
      .set(other.auth)
      .send({ ...data, kind: 'call' })
      .expect(404);
  });
  it('crea cuotas sin recargo y respeta el día original tras febrero', async () => {
    const b = await createBusiness(http, 'business');
    const customer = await http()
      .post(b.base + '/customers')
      .set(b.auth)
      .send({ firstName: 'Test' })
      .expect(201);
    const data = {
      customerId: customer.body.id as string,
      concept: 'Servicio',
      issuedAt: '2028-01-01',
      dueDate: '2028-01-31',
      amountCents: 10001,
      installments: 3,
    };
    await http()
      .post(b.base + '/debts')
      .set(b.auth)
      .send({ ...data, installments: 13 })
      .expect(400);
    for (let i = 0; i < 2; i++) {
      const response = await http()
        .post(b.base + '/debts')
        .set(b.auth)
        .send(data)
        .expect(201);
      const rows = response.body.schedule as {
        dueDate: string;
        expectedCents: number;
      }[];
      expect(rows.map((r) => r.dueDate.slice(0, 10))).toEqual([
        '2028-01-31',
        '2028-02-29',
        '2028-03-31',
      ]);
      expect(rows.reduce((sum, r) => sum + r.expectedCents, 0)).toBe(10001);
    }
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

  it('revierte el alta manual completa si no se puede aplicar el importe', async () => {
    const d = await newDebt(101000);
    const requestId = randomUUID();
    await http()
      .post(a.base + '/payments')
      .set(a.auth)
      .send({
        requestId,
        customerId,
        amountCents: 200000,
        allocations: [{ debtId: d.id, amountCents: 200000 }],
      })
      .expect(409);
    expect(
      await db.payment.findUnique({ where: { id: requestId } }),
    ).toBeNull();
    expect((await debt(d.id)).paidCents).toBe(0);
  });

  it('dos solicitudes simultáneas registran un solo efectivo y una sola reversión', async () => {
    const d = await newDebt(103000);
    const requestId = randomUUID();
    const payload = {
      requestId,
      customerId,
      amountCents: 12000,
      allocations: [{ debtId: d.id, amountCents: 12000 }],
    };
    const send = () =>
      http()
        .post(a.base + '/payments')
        .set(a.auth)
        .send(payload)
        .expect(201);
    await Promise.all([send(), send()]);
    await http()
      .post(a.base + '/payments')
      .set(a.auth)
      .send({ ...payload, amountCents: 13000 })
      .expect(409);
    const entries = await db.allocation.findMany({
      where: { paymentId: requestId },
    });
    expect(entries).toHaveLength(1);
    await http()
      .post(a.base + '/payments')
      .set(a.auth)
      .send({ ...payload, requestId: randomUUID() })
      .expect(201);
    const reverse = () =>
      http()
        .post(a.base + '/payments/allocations/' + entries[0].id + '/reverse')
        .set(a.auth)
        .expect(200);
    await Promise.all([reverse(), reverse()]);
    expect((await debt(d.id)).paidCents).toBe(12000);
    expect(
      await db.auditLog.count({
        where: { entityId: requestId, action: 'payment.reverse_allocation' },
      }),
    ).toBe(1);
  });

  it('no permite imputar un pago ignorado', async () => {
    const d = await newDebt(108000);
    const id = randomUUID();
    await http()
      .post(a.base + '/payments')
      .set(a.auth)
      .send({ requestId: id, amountCents: 17000, customerId })
      .expect(201);
    await http()
      .post(a.base + '/payments/' + id + '/ignore')
      .set(a.auth)
      .send({ ignored: true })
      .expect(200);
    await http()
      .post(a.base + '/payments/' + id + '/allocate')
      .set(a.auth)
      .send({ items: [{ debtId: d.id, amountCents: 17000 }] })
      .expect(409);
    expect((await debt(d.id)).paidCents).toBe(0);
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
