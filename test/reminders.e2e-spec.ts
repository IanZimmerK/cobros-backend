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

  it('Starter prepara el texto sin encolar ni enviar', async () => {
    const b = await createBusiness(http, 'starter');
    const c = await http()
      .post(b.base + '/customers')
      .set(b.auth)
      .send({ firstName: 'Ana', phone: '3794111111' })
      .expect(201);
    const d = await http()
      .post(b.base + '/debts')
      .set(b.auth)
      .send({ customerId: c.body.id, concept: 'Pedido', amountCents: 9000 })
      .expect(201);
    const path = b.base + '/debts/' + String(d.body.id) + '/remind';
    const r = await http()
      .get(b.base + '/debts/' + String(d.body.id) + '/reminder-draft')
      .set(b.auth)
      .expect(200);
    expect(r.body).toMatchObject({
      recipient: '5493794111111',
      queued: false,
      automatic: false,
    });
    expect(r.body.body).toContain('Ana');
    expect(
      (await http().post(path).set(b.auth).send({ mode: 'batch' })).body.queued,
    ).toBe(false);
    expect(
      await db.notification.count({
        where: { businessId: b.id, channel: 'WHATSAPP' },
      }),
    ).toBe(0);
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

  it('con WhatsApp en el plan, el borrador ofrece el envío automático', async () => {
    const c = await customer('Borrador Auto', '3624999111');
    const d = await debtDueToday(c, 100_000);
    const r = await http()
      .get(`${a.base}/debts/${d.id}/reminder-draft`)
      .set(a.auth)
      .expect(200);
    expect(r.body).toMatchObject({ automatic: true, queued: false });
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
      reason: 'Ya hay un recordatorio registrado hoy',
    });
  });

  it('evita duplicar un aviso automático y uno manual en el mismo día', async () => {
    const c = await customer('Una vez', '3624888888');
    const d = await debtDueToday(c, 553200);
    await http()
      .post(a.base + '/reminders/run')
      .set(a.auth)
      .expect(200);
    const r = await http()
      .post(a.base + '/debts/' + d.id + '/remind')
      .set(a.auth)
      .expect(200);
    expect(r.body.queued).toBe(false);
    expect(await notes(d.id)).toHaveLength(1);
  });

  it('no informa como enviado un recordatorio sin teléfono', async () => {
    const c = await customer('Contacto pendiente');
    const d = await debtDueToday(c, 420500);
    const r = await http()
      .post(a.base + '/debts/' + d.id + '/remind')
      .set(a.auth)
      .expect(200);
    expect(r.body.queued).toBe(false);
    expect(r.body.reason).toContain('WhatsApp');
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

    it('un plan sin WhatsApp no encola: ofrece el envío manual', async () => {
      const sub = await db.businessSubscription.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      const starter = await db.subscriptionPlan.findUniqueOrThrow({
        where: { code: 'starter' },
      });
      // Ni pasada la prueba ni durante ella: la prueba tiene lo que eligió.
      for (const status of ['active', 'trialing'] as const) {
        await db.businessSubscription.update({
          where: { id: sub.id },
          data: { planId: starter.id, status, whatsappAddon: false },
        });
        const c = await customer(`Sin WhatsApp ${status}`, '3624777777');
        const d = await debtDueToday(c, 300_000);
        const res = await http()
          .post(`${a.base}/debts/${d.id}/remind`)
          .set(a.auth)
          .expect(200);
        expect(res.body).toMatchObject({ queued: false });
        expect(res.body.reason).toContain('envío manual');
        expect(await notes(d.id)).toHaveLength(0);
      }
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { planId: sub.planId, status: sub.status },
      });
    });

    it('en la prueba gratis con WhatsApp, el cupo es el de la prueba', async () => {
      const sub = await db.businessSubscription.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      await db.businessSubscription.update({
        where: { id: sub.id },
        data: { status: 'trialing' },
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
        data: { status: sub.status },
      });
    });
  });
});
