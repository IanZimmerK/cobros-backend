import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import { createHmac } from 'crypto';
import request from 'supertest';
import { createBusiness, sleep, startApp, TestBusiness } from './app';

/** Hora local argentina "YYYY-MM-DDTHH:mm" de hace `minutes` minutos, como la lee la IA. */
const localTime = (minutes = 0) =>
  new Date(Date.now() - minutes * 60_000 - 3 * 3_600_000)
    .toISOString()
    .slice(0, 16);

describe('Comprobantes y antifraude', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;
  let customerId: string;
  const account = `cuenta-rc-${Date.now()}`;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http, 'business');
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
    const cb = new URL(auth.body.redirectUrl as string);
    await http().get(`${cb.pathname}${cb.search}`);
    await http()
      .patch(`${a.base}/settings`)
      .set(a.auth)
      .send({ ownerWhatsapp: '3624999999' })
      .expect(200);
    customerId = (
      await http()
        .post(`${a.base}/customers`)
        .set(a.auth)
        .send({
          firstName: 'Almacén Don José',
          phone: '3624777777',
          taxId: '20123456786',
        })
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const transfer = (amountCents: number, operationCode: string) =>
    http()
      .post(`/api/dev/payments/accounts/${account}/transfers`)
      .send({ amountCents, operationCode })
      .expect(200);
  /** Con el lector simulado, el "comprobante" es un JSON con lo que leería la IA. */
  const upload = (receipt: Record<string, unknown>, withCustomer = true) =>
    http()
      .post(`${a.base}/receipts`)
      .set(a.auth)
      .send({
        contentBase64: Buffer.from(JSON.stringify(receipt)).toString('base64'),
        mimeType: 'image/png',
        ...(withCustomer && { customerId }),
      })
      .expect(201);
  const alerts = () =>
    db.notification.findMany({
      where: { businessId: a.id, template: 'alerta_comprobante' },
    });

  it('un comprobante con el código de un pago real lo confirma e imputa a las deudas del cliente', async () => {
    const debt = (
      await http()
        .post(`${a.base}/debts`)
        .set(a.auth)
        .send({ customerId, concept: 'Pedido', amountCents: 3_000_000 })
        .expect(201)
    ).body;
    const t = await transfer(3_000_000, 'COELSA0012345');
    const payment = await db.payment.findFirstOrThrow({
      where: { businessId: a.id, providerPaymentId: t.body.paymentId },
    });
    expect(payment.matchStatus).toBe('UNMATCHED'); // pagó sin los centavos

    // La IA confunde O con 0: igual coincide.
    const r = await upload({
      amount: 30000,
      paidAt: localTime(),
      operationCode: 'C0ELSA0O12345',
    });
    expect(r.body).toMatchObject({
      status: 'MATCHED',
      paymentId: payment.id,
      customerId,
    });
    const after = await db.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    expect(after.matchStatus).toBe('MATCHED');
    const alloc = await db.allocation.findFirstOrThrow({
      where: { paymentId: payment.id },
    });
    expect(alloc).toMatchObject({ debtId: debt.id, method: 'RECEIPT_CODE' });
  });

  it('el mismo comprobante mandado otra vez se marca reutilizado y avisa al dueño', async () => {
    const r = await upload({
      amount: 30000,
      paidAt: localTime(),
      operationCode: 'COELSA0012345',
    });
    expect(r.body.status).toBe('REUSED');
    expect(
      (await alerts()).some((n) => n.body.includes('ya se había usado')),
    ).toBe(true);
  });

  it('un código que no existe en la cuenta es falso', async () => {
    const r = await upload({
      amount: 15000,
      paidAt: localTime(180),
      operationCode: 'NOEXISTE987654',
    });
    expect(r.body.status).toBe('FAKE');
    expect(
      (await alerts()).some((n) =>
        n.body.includes('no coincide con ningún pago'),
      ),
    ).toBe(true);
  });

  it('si el pago es reciente y todavía no aparece, se espera en vez de marcarlo falso', async () => {
    const r = await upload({
      amount: 15000,
      paidAt: localTime(5),
      operationCode: 'TODAVIA123456',
    });
    expect(r.body.status).toBe('READ');
  });

  it('un código real con otro importe es un comprobante adulterado', async () => {
    await transfer(1_000_000, 'REAL00999888');
    const r = await upload({
      amount: 100000,
      paidAt: localTime(),
      operationCode: 'REAL00999888',
    });
    expect(r.body).toMatchObject({
      status: 'FAKE',
      reviewNote:
        'El código existe, pero el importe no coincide con el pago real',
    });
  });

  it('la imagen del comprobante solo la ve el negocio', async () => {
    const r = await upload({ amount: 1, operationCode: null });
    await http()
      .get(`${a.base}/receipts/${r.body.id}/image`)
      .set(a.auth)
      .expect(200);
    const b = await createBusiness(http);
    await http()
      .get(`${b.base}/receipts/${r.body.id}/image`)
      .set(b.auth)
      .expect(404);
    await http().get(`/api/public/media/${r.body.mediaAssetId}`).expect(404);
  });

  it('un comprobante que llega por WhatsApp se asigna al negocio y al cliente por el teléfono', async () => {
    const debt = (
      await http()
        .post(`${a.base}/debts`)
        .set(a.auth)
        .send({ customerId, concept: 'Otro', amountCents: 500_000 })
        .expect(201)
    ).body;
    await http()
      .post(`${a.base}/debts/${debt.id}/remind`)
      .set(a.auth)
      .expect(200);
    await transfer(500_000, 'WAPP00112233');

    const content = Buffer.from(
      JSON.stringify({
        amount: 5000,
        paidAt: localTime(),
        operationCode: 'WAPP00112233',
      }),
    ).toString('base64');
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: `wamid.${Date.now()}`,
                    from: '5493624777777',
                    type: 'image',
                    image: { id: content, mime_type: 'image/png' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(body);
    const signature = `sha256=${createHmac('sha256', 'e2e-whatsapp-secret').update(raw).digest('hex')}`;
    await http()
      .post('/api/webhooks/whatsapp')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', signature)
      .send(raw)
      .expect(200);
    await http()
      .post('/api/webhooks/whatsapp')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', 'sha256=mala')
      .send(raw)
      .expect(401);

    let receipt = null;
    for (let i = 0; i < 30 && !receipt; i++) {
      await sleep(200);
      receipt = await db.receipt.findFirst({
        where: { businessId: a.id, source: 'WHATSAPP' },
      });
    }
    expect(receipt).toMatchObject({ customerId, fromPhone: '5493624777777' });
  });

  it('el alta del webhook de WhatsApp responde el desafío solo con el token correcto', async () => {
    const ok = await http()
      .get(
        '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=e2e-verify&hub.challenge=123',
      )
      .expect(200);
    expect(ok.text).toBe('123');
    await http()
      .get(
        '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=123',
      )
      .expect(403);
  });
});
