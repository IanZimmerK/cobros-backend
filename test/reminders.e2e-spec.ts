import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { NotificationsService } from '../src/notifications/notifications.service';
import { RemindersService } from '../src/reminders/reminders.service';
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

  it('el resumen diario al dueño sale por email, no por WhatsApp', async () => {
    const svc = app.get(RemindersService);
    await db.notification.deleteMany({
      where: { businessId: a.id, template: 'resumen_diario_duenio' },
    });
    await svc.ownerDigest(a.id);
    const n = await db.notification.findFirstOrThrow({
      where: { businessId: a.id, template: 'resumen_diario_duenio' },
    });
    expect(n.channel).toBe('EMAIL');
    expect(n.recipient).toMatch(/@e2e\.test$/);
    expect(n.subject).toContain('Resumen de hoy');
    expect(n.body).toContain('Vencen hoy');
  });

  describe('tope mensual de WhatsApp', () => {
    const remindAndProcess = async (name: string, phone: string) => {
      const c = await customer(name, phone);
      const d = await debtDueToday(c, 300_000);
      await http()
        .post(`${a.base}/debts/${d.id}/remind`)
        .set(a.auth)
        .expect(200);
      await app.get(NotificationsService).processQueue();
      return (await notes(d.id))[0];
    };

    it('al llegar al tope del plan, los WhatsApp no salen y queda el motivo', async () => {
      const sub = await db.businessSubscription.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      const sent = await db.notification.count({
        where: { businessId: a.id, channel: 'WHATSAPP', status: 'SENT' },
      });
      const plan = await db.subscriptionPlan.create({
        data: {
          code: `e2e-tope-${Date.now()}`,
          name: 'Tope',
          monthlyPriceCents: 0,
          yearlyPriceCents: 0,
          features: ['whatsapp'],
          isCustom: true,
          whatsappMonthlyLimit: sent,
        },
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: plan.id, status: 'active' },
      });
      const n = await remindAndProcess('Con tope', '3624666666');
      expect(n.status).toBe('SKIPPED');
      expect(n.lastError).toContain(`tope de ${sent} mensajes`);

      const summary = await http()
        .get(`${a.base}/subscription`)
        .set(a.auth)
        .expect(200);
      expect(summary.body.whatsappUsage).toEqual({
        used: sent,
        limit: sent,
        trial: false,
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: sub.planId, status: sub.status },
      });
    });

    it('un plan sin WhatsApp, pasada la prueba, no manda', async () => {
      const sub = await db.businessSubscription.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      const starter = await db.subscriptionPlan.findUniqueOrThrow({
        where: { code: 'starter' },
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: starter.id, status: 'active', whatsappAddon: false },
      });
      const n = await remindAndProcess('Sin WhatsApp', '3624777777');
      expect(n.status).toBe('SKIPPED');
      expect(n.lastError).toContain('no incluye WhatsApp');
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: sub.planId, status: sub.status },
      });
    });

    it('en la prueba gratis, cualquier plan manda WhatsApp hasta el cupo de la prueba', async () => {
      const sub = await db.businessSubscription.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      const starter = await db.subscriptionPlan.findUniqueOrThrow({
        where: { code: 'starter' },
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: starter.id, status: 'trialing', whatsappAddon: false },
      });
      const n = await remindAndProcess('En prueba', '3624888888');
      expect(n.status).toBe('SENT');
      const summary = await http()
        .get(`${a.base}/subscription`)
        .set(a.auth)
        .expect(200);
      expect(summary.body.whatsappUsage).toMatchObject({
        limit: 100,
        trial: true,
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: sub.planId, status: sub.status },
      });
    });
  });
});
