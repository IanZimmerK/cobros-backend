import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { NotificationsService } from '../src/notifications/notifications.service';
import { createBusiness, startApp, TestBusiness } from './app';

describe('Recordatorios, recibos y avisos al dueño', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;
  let today: string;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http, 'business');
    await http()
      .patch(`${a.base}/settings`)
      .set(a.auth)
      .send({ transferAlias: 'galpon.mp', ownerWhatsapp: '362 4111111' })
      .expect(200);
    const biz = await db.business.findUniqueOrThrow({ where: { id: a.id } });
    today = new Date().toLocaleDateString('en-CA', { timeZone: biz.timezone });
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const customer = async (firstName: string, phone?: string) =>
    (
      await http()
        .post(`${a.base}/customers`)
        .set(a.auth)
        .send({ firstName, phone })
        .expect(201)
    ).body.id as string;
  const debtDueToday = async (customerId: string, amountCents: number) =>
    (
      await http()
        .post(`${a.base}/debts`)
        .set(a.auth)
        .send({
          customerId,
          concept: 'Pedido',
          amountCents,
          issuedAt: today,
          dueDate: today,
        })
        .expect(201)
    ).body as { id: string; expectedCents: number };
  const notes = (debtId: string) =>
    db.notification.findMany({
      where: { debtId },
      orderBy: { createdAt: 'asc' },
    });

  it('el día del vencimiento sale un recordatorio con monto exacto y alias, una sola vez', async () => {
    const c = await customer('José Fernández', '3624222222');
    const d = await debtDueToday(c, 5_000_000);
    const run = await http()
      .post(`${a.base}/reminders/run`)
      .set(a.auth)
      .expect(200);
    expect(run.body.queued).toBeGreaterThanOrEqual(1);
    const [n] = await notes(d.id);
    expect(n).toMatchObject({
      channel: 'WHATSAPP',
      template: 'recordatorio_vencimiento',
      recipient: '5493624222222',
      status: 'QUEUED',
    });
    expect(n.body).toContain('hoy');
    expect(n.body).toContain('galpon.mp');
    expect(n.body).toContain('50.000,01');

    await http().post(`${a.base}/reminders/run`).set(a.auth).expect(200);
    expect(await notes(d.id)).toHaveLength(1);
  });

  it('un cliente sin WhatsApp queda registrado como no enviado', async () => {
    const c = await customer('Sin Teléfono');
    const d = await debtDueToday(c, 1_000_000);
    await http().post(`${a.base}/reminders/run`).set(a.auth).expect(200);
    const [n] = await notes(d.id);
    expect(n).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Sin teléfono o email',
    });
  });

  it('al pagar se corta el recordatorio, sale el recibo y se avisa al dueño', async () => {
    const c = await customer('Kiosco El Pibe', '3624333333');
    const d = await debtDueToday(c, 2_000_000);
    await http().post(`${a.base}/reminders/run`).set(a.auth).expect(200);
    const pay = await http()
      .post(`${a.base}/payments`)
      .set(a.auth)
      .send({
        amountCents: d.expectedCents,
        customerId: c,
        allocations: [{ debtId: d.id, amountCents: d.expectedCents }],
      })
      .expect(201);

    const [reminder] = await notes(d.id);
    expect(reminder).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Se pagó la deuda',
    });

    const sent = await db.notification.findMany({
      where: { paymentId: pay.body.id },
    });
    expect(sent.map((n) => [n.template, n.recipient]).sort()).toEqual([
      ['aviso_pago_duenio', '5493624111111'],
      ['recibo_pago', '5493624333333'],
    ]);
    expect(sent.find((n) => n.template === 'recibo_pago')!.body).toContain(
      'saldo pendiente es $0,00',
    );
  });

  it('se puede mandar un recordatorio a mano, uno por día', async () => {
    const c = await customer('Almacén Sol', '3624444444');
    const d = await debtDueToday(c, 300_000);
    const first = await http()
      .post(`${a.base}/debts/${d.id}/remind`)
      .set(a.auth)
      .expect(200);
    expect(first.body).toMatchObject({ queued: true, reason: null });
    const again = await http()
      .post(`${a.base}/debts/${d.id}/remind`)
      .set(a.auth)
      .expect(200);
    expect(again.body).toMatchObject({
      queued: false,
      reason: 'Ya se mandó un recordatorio hoy',
    });
  });

  it('pausar los recordatorios de un cliente evita el envío', async () => {
    const c = await customer('Pausado', '3624555555');
    const d = await debtDueToday(c, 400_000);
    await http().post(`${a.base}/debts/${d.id}/remind`).set(a.auth).expect(200);
    await http()
      .patch(`${a.base}/customers/${c}`)
      .set(a.auth)
      .send({ remindersPaused: true })
      .expect(200);
    const svc = app.get(NotificationsService);
    await svc.processQueue();
    const [n] = await notes(d.id);
    expect(n).toMatchObject({
      status: 'SKIPPED',
      lastError: 'Recordatorios pausados para este cliente',
    });
  });
});
