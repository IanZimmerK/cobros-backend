import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, sleep, startApp, TestBusiness } from './app';

/**
 * Criterios de aceptación imprescindibles (punto 10 del plan maestro) y
 * controles de seguridad, contra la API real y Postgres.
 */
describe('Criterios de aceptación de la base', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('cotiza y cobra módulos sin aceptar precios ni códigos de otro negocio', async () => {
    const selection = { members: 3, modules: ['mercadopago'] };
    const quote = await http()
      .post('/api/plans/quote')
      .send(selection)
      .expect(200);
    expect(quote.body).toMatchObject({
      monthlyPriceCents: 2500000,
      maxMembers: 3,
      features: ['online_payments'],
      whatsappMode: 'plataforma',
    });
    await http()
      .post('/api/plans/quote')
      .send({ ...selection, modules: ['batch'] })
      .expect(400);
    await http()
      .post('/api/plans/quote')
      .send({ ...selection, cents: 1 })
      .expect(400);
    const details = {
      email: 'flex' + Date.now() + '@test.com',
      firstName: 'Ana',
      lastName: 'Test',
      businessName: 'Flex test',
      password: 'test123456',
      phone: '123456789',
      address: 'Centro',
      category: 'RETAIL',
      transferAlias: 'tienda.mp',
      selection,
      planCode: quote.body.code as string,
    };
    await http()
      .post('/api/auth/register')
      .send({ ...details, selection: { members: 1, modules: [] } })
      .expect(409);
    const r = await http().post('/api/auth/register').send(details).expect(201);
    const business = r.body.user.memberships[0].business as {
      id: string;
      phone: string;
    };
    expect(business.phone).toBe(details.phone);
    const path = '/api/businesses/' + business.id + '/subscription';
    const auth = { Authorization: 'Bearer ' + String(r.body.accessToken) };
    const info = await http().get(path).set(auth).expect(200);
    expect(info.body.amountCents).toBe(2500000);
    const other = await createBusiness(http, 'starter');
    await http()
      .post(other.base + '/subscription/checkout')
      .set(other.auth)
      .send({ planCode: details.planCode })
      .expect(400);
    const co = await http()
      .post(path + '/checkout')
      .set(auth)
      .send({ planCode: details.planCode })
      .expect(201);
    const id = (co.body.checkoutUrl as string).split('/').pop()!;
    await http()
      .post('/api/dev/billing/checkouts/' + id + '/authorize')
      .send({ result: 'approved' })
      .expect(200);
    await sleep(300);
    await http()
      .post('/api/dev/billing/subscriptions/' + id + '/charge')
      .send({ result: 'approved' })
      .expect(200);
    await sleep(300);
    const paid = await http().get(path).set(auth);
    expect(paid.body.status).toBe('active');
    expect(paid.body.invoices[0].amountCents).toBe(2500000);
    const next = { members: 2, modules: ['whatsapp'] };
    const lower = await http().post('/api/plans/quote').send(next).expect(200);
    await http()
      .post(path + '/change-plan')
      .set(auth)
      .send({ selection: next, planCode: lower.body.code })
      .expect(200);
    expect((await http().get(path).set(auth)).body.plan.features).toEqual([
      'online_payments',
    ]);
    await http()
      .post('/api/dev/billing/subscriptions/' + id + '/charge')
      .send({ result: 'approved' })
      .expect(200);
    await sleep(300);
    const after = await http().get(path).set(auth);
    expect(after.body.amountCents).toBe(2300000);
    expect(after.body.plan.features).toEqual(['whatsapp', 'reminders']);
    expect(JSON.stringify((await http().get('/api/plans')).body)).not.toContain(
      'flex-',
    );
  });
  /** Conecta Mercado Pago (simulado) con la cuenta indicada. */
  async function connectMercadoPago(b: TestBusiness, account: string) {
    const start = await http()
      .post(`${b.base}/integrations/mercadopago/connect`)
      .set(b.auth);
    const url = new URL(start.body.authorizationUrl as string);
    const auth = await http()
      .post('/api/dev/payments/oauth/authorize')
      .send({
        state: url.searchParams.get('state'),
        redirectUri: url.searchParams.get('redirect_uri'),
        account,
      });
    const callback = new URL(auth.body.redirectUrl as string);
    return http().get(`${callback.pathname}${callback.search}`);
  }

  describe('1 · dos empresas no ven datos de la otra', () => {
    let a: TestBusiness;
    let b: TestBusiness;

    beforeAll(async () => {
      a = await createBusiness(http);
      b = await createBusiness(http);
      await http()
        .post(`${a.base}/customers`)
        .set(a.auth)
        .send({ firstName: 'ClienteDeA', lastName: 'Pérez' });
    });

    it.each([
      'customers',
      'members',
      'subscription',
      'integrations/mercadopago',
      'notifications',
    ])('B no puede leer %s de A', async (path) => {
      const res = await http().get(`${a.base}/${path}`).set(b.auth);
      expect(res.status).toBe(403);
    });

    it('los listados de B no incluyen clientes de A', async () => {
      const customers = await http().get(`${b.base}/customers`).set(b.auth);
      expect(JSON.stringify(customers.body)).not.toContain('ClienteDeA');
    });
  });

  describe('2 · un negocio no obtiene funciones fuera de su plan', () => {
    let starter: TestBusiness;
    beforeAll(async () => {
      starter = await createBusiness(http, 'starter');
    });

    it('la prueba conserva su plan hasta el primer pago y una baja espera la renovación', async () => {
      const b = await createBusiness(http, 'starter');
      const path = b.base + '/subscription';
      const summary = async () =>
        (await http().get(path).set(b.auth).expect(200)).body as {
          plan: { code: string };
          scheduledPlan: { code: string } | null;
          status: string;
        };
      const change = (planCode: string) =>
        http()
          .post(path + '/change-plan')
          .set(b.auth)
          .send({ planCode });
      await change('business').expect(402);
      const co = await http()
        .post(path + '/checkout')
        .set(b.auth)
        .send({ planCode: 'business' })
        .expect(201);
      const id = (co.body.checkoutUrl as string).split('/').pop()!;
      await http()
        .post('/api/dev/billing/checkouts/' + id + '/authorize')
        .send({ result: 'approved' })
        .expect(200);
      await sleep(300);
      expect(await summary()).toMatchObject({
        status: 'trialing',
        plan: { code: 'starter' },
        scheduledPlan: { code: 'business' },
      });
      await http()
        .post(b.base + '/integrations/mercadopago/connect')
        .set(b.auth)
        .expect(403);
      await change('pro').expect(409);
      await http()
        .post(path + '/checkout')
        .set(b.auth)
        .send({ planCode: 'pro' })
        .expect(409);
      const charge = async (result: string) => {
        await http()
          .post('/api/dev/billing/subscriptions/' + id + '/charge')
          .send({ result })
          .expect(200);
        await sleep(300);
      };
      await charge('rejected');
      expect((await summary()).plan.code).toBe('starter');
      await charge('approved');
      expect(await summary()).toMatchObject({
        status: 'active',
        plan: { code: 'business' },
        scheduledPlan: null,
      });
      await connectMercadoPago(b, 'plan-test-account');
      await change('starter').expect(200);
      expect(await summary()).toMatchObject({
        plan: { code: 'business' },
        scheduledPlan: { code: 'starter' },
      });
      await change('business').expect(200);
      expect((await summary()).scheduledPlan).toBeNull();
      await change('starter').expect(200);
      await charge('approved');
      expect(await summary()).toMatchObject({
        plan: { code: 'starter' },
        scheduledPlan: null,
      });
      await http()
        .post(b.base + '/integrations/mercadopago/sync')
        .set(b.auth)
        .expect(403);
      await change('business').expect(402);
    });
    it('Starter no puede conectar Mercado Pago', async () => {
      expect(
        (
          await http()
            .post(`${starter.base}/integrations/mercadopago/connect`)
            .set(starter.auth)
        ).status,
      ).toBe(403);
    });

    it('subir de plan con un plan pago requiere el pago confirmado', async () => {
      await db.businessSubscription.update({
        where: { businessId: starter.id },
        data: {
          status: 'active',
          currentPeriodEnd: new Date(Date.now() + 20 * 864e5),
        },
      });
      const res = await http()
        .post(`${starter.base}/subscription/change-plan`)
        .set(starter.auth)
        .send({ planCode: 'business' });
      expect(res.status).toBe(402);
    });
  });

  describe('3 · conectar y desconectar Mercado Pago', () => {
    it('al desvincular se borran los tokens y se puede volver a conectar', async () => {
      const a = await createBusiness(http);
      expect(
        (await connectMercadoPago(a, 'cuenta-x')).headers.location,
      ).toContain('mp=connected');

      const off = await http()
        .delete(`${a.base}/integrations/mercadopago`)
        .set(a.auth);
      expect(off.body.status).toBe('DISCONNECTED');
      const conn = await db.merchantPaymentConnection.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      expect(conn.accessTokenEnc).toBeNull();
      expect(conn.refreshTokenEnc).toBeNull();

      expect(
        (await connectMercadoPago(a, 'cuenta-x')).headers.location,
      ).toContain('mp=connected');
    });
  });

  describe('4 · renovación fallida, cancelación, restauración y fin de prueba', () => {
    it('recorre el ciclo de vida de la suscripción', async () => {
      const a = await createBusiness(http, 'pro');
      // Fin de la prueba sin pago → mora → suspendida (solo lectura).
      await db.businessSubscription.update({
        where: { businessId: a.id },
        data: { trialEndsAt: new Date(Date.now() - 864e5) },
      });
      expect(
        (await http().get(`${a.base}/subscription`).set(a.auth)).body.status,
      ).toBe('past_due');
      await db.businessSubscription.update({
        where: { businessId: a.id },
        data: { trialEndsAt: new Date(Date.now() - 10 * 864e5) },
      });
      expect(
        (await http().get(`${a.base}/subscription`).set(a.auth)).body.status,
      ).toBe('suspended');
      expect(
        (
          await http()
            .post(`${a.base}/customers`)
            .set(a.auth)
            .send({ firstName: 'X', lastName: 'Y' })
        ).status,
      ).toBe(402);

      // Regularizar: pago inmediato → activa.
      const co = await http()
        .post(`${a.base}/subscription/checkout`)
        .set(a.auth)
        .send({ planCode: 'pro' });
      const mandate = (co.body.checkoutUrl as string).split('/').pop()!;
      await http()
        .post(`/api/dev/billing/checkouts/${mandate}/authorize`)
        .send({ result: 'approved' });
      await sleep(300);
      expect(
        (await http().get(`${a.base}/subscription`).set(a.auth)).body.status,
      ).toBe('active');

      // Renovación rechazada: comprobante FAILED, sigue activa hasta fin de período.
      await http()
        .post(`/api/dev/billing/subscriptions/${mandate}/charge`)
        .send({ result: 'rejected' });
      await sleep(300);
      let sub = (await http().get(`${a.base}/subscription`).set(a.auth)).body;
      expect(sub.status).toBe('active');
      expect(sub.invoices.map((i: { status: string }) => i.status)).toContain(
        'FAILED',
      );

      // Cancelar (pausa el débito) y restaurar.
      expect(
        (await http().post(`${a.base}/subscription/cancel`).set(a.auth)).body
          .cancelAtPeriodEnd,
      ).toBe(true);
      expect(
        (await http().get(`/api/dev/billing/checkouts/${mandate}`)).body.status,
      ).toBe('paused');
      expect(
        (await http().post(`${a.base}/subscription/resume`).set(a.auth)).body
          .cancelAtPeriodEnd,
      ).toBe(false);

      // Cancelación al fin del período → canceled.
      await http().post(`${a.base}/subscription/cancel`).set(a.auth);
      await db.businessSubscription.update({
        where: { businessId: a.id },
        data: { currentPeriodEnd: new Date(Date.now() - 1000) },
      });
      sub = (await http().get(`${a.base}/subscription`).set(a.auth)).body;
      expect(sub.status).toBe('canceled');
    });
  });

  describe('Panel Super Admin', () => {
    it('cambia el plan de una empresa (subir y bajar) y queda auditado', async () => {
      const admin = await createBusiness(http, 'starter');
      const target = await createBusiness(http, 'starter');
      await db.user.update({
        where: { email: admin.email },
        data: { platformRole: 'SUPER_ADMIN' },
      });
      const up = await http()
        .post(`/api/admin/businesses/${target.id}/subscription/plan`)
        .set(admin.auth)
        .send({ planCode: 'enterprise', reason: 'Acuerdo comercial' });
      expect(up.status).toBe(200);
      expect(up.body.subscription.plan.code).toBe('enterprise');
      const down = await http()
        .post(`/api/admin/businesses/${target.id}/subscription/plan`)
        .set(admin.auth)
        .send({ planCode: 'pro', reason: 'Vuelve a su plan' });
      expect(down.body.subscription.plan.code).toBe('pro');
      expect(down.body.audit.map((a: { action: string }) => a.action)).toEqual([
        'subscription.plan_changed',
        'subscription.plan_changed',
      ]);
      // La empresa ve el plan nuevo y sus funciones (Pro incluye cobros online).
      expect(
        (
          await http()
            .post(`${target.base}/integrations/mercadopago/connect`)
            .set(target.auth)
        ).status,
      ).toBe(201);
      // Desactivar y volver a activar.
      const off = await http()
        .post(`/api/admin/businesses/${target.id}/subscription/status`)
        .set(admin.auth)
        .send({ status: 'suspended', reason: 'Pedido del cliente' });
      expect(off.body.subscription.status).toBe('suspended');
      expect(
        (
          await http()
            .post(`${target.base}/customers`)
            .set(target.auth)
            .send({ firstName: 'X', lastName: 'Y' })
        ).status,
      ).toBe(402);
      const on = await http()
        .post(`/api/admin/businesses/${target.id}/subscription/status`)
        .set(admin.auth)
        .send({ status: 'active', months: 1, reason: 'Reactivación' });
      expect(on.body.subscription.status).toBe('active');
      // Una empresa común no puede usar el panel central para cambiarse el plan.
      expect(
        (
          await http()
            .post(`/api/admin/businesses/${target.id}/subscription/plan`)
            .set(target.auth)
            .send({ planCode: 'enterprise', reason: 'Intento' })
        ).status,
      ).toBe(403);
    });

    it('WhatsApp: incluido desde Business y adicional en Starter/Pro', async () => {
      const admin = await createBusiness(http, 'starter');
      const shop = await createBusiness(http, 'starter');
      await db.user.update({
        where: { email: admin.email },
        data: { platformRole: 'SUPER_ADMIN' },
      });
      const plans = (await http().get('/api/plans')).body as {
        code: string;
        features: string[];
        whatsappAddonPriceCents: number | null;
      }[];
      const byCode = Object.fromEntries(plans.map((p) => [p.code, p]));
      expect(byCode.business.features).toContain('whatsapp');
      expect(byCode.pro.features).toContain('whatsapp');
      expect(byCode.pro.whatsappAddonPriceCents).toBeNull();

      const on = await http()
        .post(`/api/admin/businesses/${shop.id}/subscription/whatsapp`)
        .set(admin.auth)
        .send({ enabled: true, reason: 'Contrató el adicional' });
      expect(on.status).toBe(200);
      expect(on.body.subscription.whatsappAddon).toBe(true);

      // Un plan que ya lo incluye no admite el adicional.
      const biz = await createBusiness(http, 'business');
      expect(
        (
          await http()
            .post(`/api/admin/businesses/${biz.id}/subscription/whatsapp`)
            .set(admin.auth)
            .send({ enabled: true, reason: 'No corresponde' })
        ).status,
      ).toBe(400);
    });

    it('Enterprise: contacto desde /precios y alta de empresa a medida', async () => {
      // Email único: la base E2E conserva datos entre corridas.
      const ownerEmail = `laura-${Date.now()}@cadena.test`;
      const admin = await createBusiness(http, 'starter');
      await db.user.update({
        where: { email: admin.email },
        data: { platformRole: 'SUPER_ADMIN' },
      });
      const sent = await http().post('/api/public/enterprise-leads').send({
        name: 'Laura Gómez',
        email: ownerEmail,
        company: 'Cadena Norte',
        branches: 12,
        message: 'Somos 12 sucursales y vendemos a cuenta corriente',
      });
      expect(sent.status).toBe(201);
      expect(
        (await http().post('/api/public/enterprise-leads').send({ name: 'x' }))
          .status,
      ).toBe(400);
      const leads = await http().get('/api/admin/leads').set(admin.auth);
      const lead = leads.body.find(
        (l: { email: string }) => l.email === ownerEmail,
      );
      expect(lead.status).toBe('NEW');

      const created = await http()
        .post('/api/admin/businesses')
        .set(admin.auth)
        .send({
          businessName: 'Cadena Norte',
          category: 'OTHER',
          ownerEmail: ownerEmail,
          plan: {
            monthlyPriceCents: 25000000,
            yearlyPriceCents: 250000000,
            maxMembers: 30,
            features: ['online_payments', 'reminders', 'whatsapp'],
          },
          months: 3,
          leadId: lead.id,
          reason: 'Contrato anual firmado',
        });
      expect(created.status).toBe(201);
      expect(created.body.ownerExisting).toBe(false);
      const token = created.body.invitationToken as string;

      // El plan a medida no se ofrece al público.
      const pub = await http().get('/api/plans');
      expect(
        pub.body.some((p: { code: string }) => p.code.startsWith('custom-')),
      ).toBe(false);

      // La dueña activa su cuenta y entra como propietaria con su plan.
      const accepted = await http().post('/api/invitations/accept').send({
        token,
        firstName: 'Laura',
        lastName: 'Gómez',
        password: 'ClaveSegura123',
      });
      expect(accepted.status).toBe(201);
      // Sin pasar por /auth/login: no consume el cupo del test de fuerza bruta.
      const membership = await db.membership.findFirstOrThrow({
        where: { user: { email: ownerEmail } },
        include: {
          business: { include: { subscription: { include: { plan: true } } } },
        },
      });
      expect(membership.role).toBe('OWNER');
      expect(membership.business.subscription).toMatchObject({
        status: 'active',
        plan: { maxMembers: 30, isCustom: true },
      });
      expect(
        (await db.salesLead.findUniqueOrThrow({ where: { id: lead.id } }))
          .status,
      ).toBe('WON');
    });

    it('edita precios y contenido de un plan y se ve en /precios', async () => {
      const admin = await createBusiness(http, 'starter');
      const owner = await createBusiness(http, 'business');
      await db.user.update({
        where: { email: admin.email },
        data: { platformRole: 'SUPER_ADMIN' },
      });
      const original = await db.subscriptionPlan.findUniqueOrThrow({
        where: { code: 'business' },
      });
      const list = await http().get('/api/admin/plans').set(admin.auth);
      expect(list.status).toBe(200);
      const row = list.body.find(
        (p: { code: string }) => p.code === 'business',
      );
      expect(row.subscribers).toBeGreaterThanOrEqual(1);

      const edit = await http()
        .patch('/api/admin/plans/business')
        .set(admin.auth)
        .send({
          monthlyPriceCents: 7000000,
          yearlyPriceCents: 70000000,
          description: 'Para negocios que crecen',
          highlights: ['Todo incluido'],
          featured: true,
          reason: 'Actualización de precios',
        });
      expect(edit.status).toBe(200);
      const pub = await http().get('/api/plans');
      const shown = pub.body.find(
        (p: { code: string }) => p.code === 'business',
      );
      expect(shown).toMatchObject({
        monthlyPriceCents: 7000000,
        description: 'Para negocios que crecen',
        highlights: ['Todo incluido'],
        featured: true,
      });
      const audit = await db.auditLog.findFirst({
        where: { action: 'plan.updated', entityId: original.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(audit?.metadata).toMatchObject({
        reason: 'Actualización de precios',
      });

      // Validaciones y permisos.
      expect(
        (
          await http()
            .patch('/api/admin/plans/business')
            .set(admin.auth)
            .send({ features: ['teletransporte'], reason: 'Prueba mala' })
        ).status,
      ).toBe(400);
      expect(
        (
          await http()
            .patch('/api/admin/plans/business')
            .set(owner.auth)
            .send({ monthlyPriceCents: 1, reason: 'Me lo bajo' })
        ).status,
      ).toBe(403);

      // Un plan inactivo no se ofrece.
      await http()
        .patch('/api/admin/plans/business')
        .set(admin.auth)
        .send({ active: false, reason: 'Se discontinúa' });
      expect(
        (await http().get('/api/plans')).body.map(
          (p: { code: string }) => p.code,
        ),
      ).not.toContain('business');

      const { id, code, ...restore } = original;
      void id;
      void code;
      await db.subscriptionPlan.update({
        where: { code: 'business' },
        data: restore,
      });
    });

    it('da y quita acceso al equipo; quitarlo corta el acceso en el momento', async () => {
      const admin = await createBusiness(http, 'starter');
      const other = await createBusiness(http, 'starter');
      await db.user.update({
        where: { email: admin.email },
        data: { platformRole: 'SUPER_ADMIN' },
      });
      const team = await http()
        .post('/api/admin/team')
        .set(admin.auth)
        .send({ email: other.email });
      expect(team.status).toBe(201);
      expect(
        (await http().get('/api/admin/overview').set(other.auth)).status,
      ).toBe(200);
      const member = (team.body as { id: string; email: string }[]).find(
        (m) => m.email === other.email,
      )!;
      const me = (team.body as { id: string; email: string }[]).find(
        (m) => m.email === admin.email,
      )!;
      expect(
        (await http().delete(`/api/admin/team/${me.id}`).set(admin.auth))
          .status,
      ).toBe(400);
      expect(
        (await http().delete(`/api/admin/team/${member.id}`).set(admin.auth))
          .status,
      ).toBe(200);
      expect(
        (await http().get('/api/admin/overview').set(other.auth)).status,
      ).toBe(403);
      expect(
        (
          await http()
            .post('/api/admin/team')
            .set(admin.auth)
            .send({ email: 'no-existe@e2e.test' })
        ).status,
      ).toBe(404);
    });
  });

  describe('Seguridad', () => {
    it('responde con encabezados de seguridad y sin x-powered-by', async () => {
      const res = await http().get('/api/health');
      expect(res.body).toEqual({ status: 'ok', db: 'ok' });
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toBeDefined();
    });

    it('las rutas del panel exigen un token válido', async () => {
      const a = await createBusiness(http, 'starter');
      expect((await http().get(`${a.base}/customers`)).status).toBe(401);
      expect(
        (
          await http()
            .get(`${a.base}/customers`)
            .set('Authorization', 'Bearer token.falso.x')
        ).status,
      ).toBe(401);
    });

    it('rechaza campos que no corresponden (p. ej. intentar elegir el rol de plataforma)', async () => {
      const res = await http()
        .post('/api/auth/register')
        .send({
          email: `x+${Date.now()}@e2e.test`,
          password: 'secreta123',
          firstName: 'A',
          lastName: 'B',
          businessName: 'Hack',
          platformRole: 'SUPER_ADMIN',
        });
      expect(res.status).toBe(400);
    });

    it('un usuario común no entra al panel central', async () => {
      const a = await createBusiness(http, 'starter');
      expect((await http().get('/api/admin/overview').set(a.auth)).status).toBe(
        403,
      );
    });

    it('limita los intentos de login (fuerza bruta)', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        statuses.push(
          (
            await http()
              .post('/api/auth/login')
              .send({ email: 'nadie@e2e.test', password: 'incorrecta' })
          ).status,
        );
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses).toContain(429);
    });
  });
});
