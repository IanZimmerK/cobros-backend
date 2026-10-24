import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomBytes } from 'crypto';
import request from 'supertest';
import { PaymentsService } from '../src/payments/payments.service';
import { createBusiness, localDay, sleep, startApp, TestBusiness } from './app';

/**
 * Criterios de aceptación imprescindibles (punto 10 del plan maestro) y
 * controles de seguridad, contra la API real y Postgres.
 */
describe('TURNIX · criterios de aceptación', () => {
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

  const slots = async (b: TestBusiness, day = localDay(3)) =>
    (
      await http()
        .get(
          `${b.base}/availability?serviceId=${b.serviceId}&staffId=${b.staffId}&date=${day}`,
        )
        .set(b.auth)
    ).body.slots as string[];

  const book = (b: TestBusiness, startsAt: string, firstName = 'Juan') =>
    http()
      .post(`${b.base}/bookings`)
      .set(b.auth)
      .send({
        serviceId: b.serviceId,
        staffId: b.staffId,
        startsAt,
        customer: { firstName, lastName: 'Pérez' },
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
      await book(a, (await slots(a))[2], 'ClienteDeA');
    });

    it.each([
      'bookings?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z',
      'customers',
      'members',
      'subscription',
      'cash/current',
      'integrations/mercadopago',
      'notifications',
    ])('B no puede leer %s de A', async (path) => {
      const res = await http().get(`${a.base}/${path}`).set(b.auth);
      expect(res.status).toBe(403);
    });

    it('los listados de B no incluyen clientes ni turnos de A', async () => {
      const customers = await http().get(`${b.base}/customers`).set(b.auth);
      expect(JSON.stringify(customers.body)).not.toContain('ClienteDeA');
    });
  });

  describe('2 · cada empresa cobra con su propio Mercado Pago', () => {
    it('un pago de A no se puede conciliar como de B ni B puede devolverlo', async () => {
      const a = await createBusiness(http);
      const b = await createBusiness(http);
      expect(
        (await connectMercadoPago(a, 'cuenta-a')).headers.location,
      ).toContain('mp=connected');
      expect(
        (await connectMercadoPago(b, 'cuenta-b')).headers.location,
      ).toContain('mp=connected');
      await http()
        .patch(`${a.base}/settings`)
        .set(a.auth)
        .send({ onlinePaymentMode: 'DEPOSIT' });

      const booking = await http()
        .post(`/api/public/businesses/${a.slug}/bookings`)
        .send({
          serviceId: a.serviceId,
          staffId: a.staffId,
          startsAt: (await slots(a))[5],
          customer: {
            firstName: 'Lu',
            lastName: 'G',
            email: 'lu@e2e.test',
            phone: '1155550000',
          },
        });
      expect(booking.status).toBe(201);
      const pref = (booking.body.payment.checkoutUrl as string)
        .split('/')
        .pop();
      const paid = await http()
        .post(`/api/dev/payments/preferences/${pref}/pay`)
        .send({ result: 'approved' });
      await sleep(300);

      const payment = await db.payment.findFirstOrThrow({
        where: { providerPaymentId: paid.body.paymentId },
      });
      expect(payment).toMatchObject({ businessId: a.id, status: 'APPROVED' });

      // Notificación con ?business=B: con el token de B el pago no existe → se ignora.
      const body = {
        id: `evt_${randomBytes(4).toString('hex')}`,
        type: 'payment',
        paymentId: paid.body.paymentId,
      };
      const sig = createHmac('sha256', 'turnix-fake-payments')
        .update(JSON.stringify(body))
        .digest('hex');
      const forged = await http()
        .post(`/api/webhooks/payments/fake?business=${b.id}`)
        .set('x-fake-signature', sig)
        .send(body);
      expect(forged.body.result).toBe('ignored');

      expect(
        (
          await http()
            .post(`${b.base}/payments/${payment.id}/refund`)
            .set(b.auth)
        ).status,
      ).toBe(404);
      const [connA, connB] = await Promise.all(
        [a, b].map((x) =>
          db.merchantPaymentConnection.findUniqueOrThrow({
            where: { businessId: x.id },
          }),
        ),
      );
      expect(connA.providerUserId).not.toBe(connB.providerUserId);
      expect(connA.accessTokenEnc).toMatch(/^v1\./);
    });
  });

  describe('3 · una reserva no se confirma dos veces', () => {
    it('de dos pedidos simultáneos al mismo horario, uno entra y el otro recibe 409', async () => {
      const a = await createBusiness(http);
      const slot = (await slots(a))[8];
      const results = await Promise.all([
        book(a, slot, 'Uno'),
        book(a, slot, 'Dos'),
        book(a, slot, 'Tres'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    });
  });

  describe('4 · un negocio no obtiene funciones fuera de su plan', () => {
    let starter: TestBusiness;
    beforeAll(async () => {
      starter = await createBusiness(http, 'starter');
    });

    it.each([
      'cash/current',
      'inventory/products',
      `reports/staff?from=${localDay(0)}&to=${localDay(1)}`,
    ])('Starter no accede a %s', async (path) => {
      expect(
        (await http().get(`${starter.base}/${path}`).set(starter.auth)).status,
      ).toBe(403);
    });

    it('Starter no puede conectar Mercado Pago ni activar cobros online', async () => {
      expect(
        (
          await http()
            .post(`${starter.base}/integrations/mercadopago/connect`)
            .set(starter.auth)
        ).status,
      ).toBe(403);
      expect(
        (
          await http()
            .patch(`${starter.base}/settings`)
            .set(starter.auth)
            .send({ onlinePaymentMode: 'DEPOSIT' })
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

  describe('5 · un webhook duplicado o tardío no duplica ni deshace', () => {
    it('el mismo cobro notificado varias veces deja un solo comprobante', async () => {
      const a = await createBusiness(http, 'pro');
      const co = await http()
        .post(`${a.base}/subscription/checkout`)
        .set(a.auth)
        .send({ planCode: 'pro' });
      const mandate = (co.body.checkoutUrl as string).split('/').pop()!;
      await http()
        .post(`/api/dev/billing/checkouts/${mandate}/authorize`)
        .send({ result: 'approved' });
      await db.businessSubscription.update({
        where: { businessId: a.id },
        data: { trialEndsAt: new Date(Date.now() - 1000) },
      });
      const charge = await http()
        .post(`/api/dev/billing/subscriptions/${mandate}/charge`)
        .send({ result: 'approved' });
      await sleep(300);

      for (let i = 0; i < 3; i++) {
        const body = {
          id: `evt_dup_${i}`,
          topic: 'payment',
          resourceId: charge.body.id,
        };
        const sig = createHmac('sha256', 'turnix-fake-billing')
          .update(JSON.stringify(body))
          .digest('hex');
        await http()
          .post('/api/webhooks/billing/fake')
          .set('x-fake-signature', sig)
          .send(body);
        await http()
          .post('/api/webhooks/billing/fake')
          .set('x-fake-signature', sig)
          .send(body);
      }
      expect(
        await db.subscriptionInvoice.count({
          where: { providerPaymentId: charge.body.id },
        }),
      ).toBe(1);
      const sub = (await http().get(`${a.base}/subscription`).set(a.auth)).body;
      expect(sub.status).toBe('active');

      const forged = await http()
        .post('/api/webhooks/billing/fake')
        .set('x-fake-signature', 'falsa')
        .send({ id: 'x', topic: 'payment', resourceId: charge.body.id });
      expect(forged.status).toBe(401);
    });
  });

  describe('6 · desconectar y reconectar Mercado Pago', () => {
    it('al desvincular se borran los tokens y se liberan los turnos que esperaban pago', async () => {
      const a = await createBusiness(http);
      await connectMercadoPago(a, 'cuenta-x');
      await http()
        .patch(`${a.base}/settings`)
        .set(a.auth)
        .send({ onlinePaymentMode: 'DEPOSIT' });
      const pending = await http()
        .post(`/api/public/businesses/${a.slug}/bookings`)
        .send({
          serviceId: a.serviceId,
          staffId: a.staffId,
          startsAt: (await slots(a))[3],
          customer: {
            firstName: 'P',
            lastName: 'Q',
            email: 'p@e2e.test',
            phone: '1155550000',
          },
        });
      expect(
        (await http().get(`/api/public/bookings/${pending.body.manageToken}`))
          .body.payment.status,
      ).toBe('PENDING');

      const off = await http()
        .delete(`${a.base}/integrations/mercadopago`)
        .set(a.auth);
      expect(off.body.status).toBe('DISCONNECTED');
      const conn = await db.merchantPaymentConnection.findUniqueOrThrow({
        where: { businessId: a.id },
      });
      expect(conn.accessTokenEnc).toBeNull();
      expect(
        (await http().get(`/api/public/bookings/${pending.body.manageToken}`))
          .body.status,
      ).toBe('CANCELED');

      expect(
        (await connectMercadoPago(a, 'cuenta-x')).headers.location,
      ).toContain('mp=connected');
    });

    it('si el pago no llega a tiempo, el turno se libera', async () => {
      const a = await createBusiness(http);
      await connectMercadoPago(a, 'cuenta-y');
      await http()
        .patch(`${a.base}/settings`)
        .set(a.auth)
        .send({ onlinePaymentMode: 'DEPOSIT' });
      const slot = (await slots(a))[6];
      const res = await http()
        .post(`/api/public/businesses/${a.slug}/bookings`)
        .send({
          serviceId: a.serviceId,
          staffId: a.staffId,
          startsAt: slot,
          customer: {
            firstName: 'R',
            lastName: 'S',
            email: 'r@e2e.test',
            phone: '1155550000',
          },
        });
      await db.payment.updateMany({
        where: { businessId: a.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await app.get(PaymentsService).expireHolds();
      expect(
        (await http().get(`/api/public/bookings/${res.body.manageToken}`)).body
          .status,
      ).toBe('CANCELED');
      expect(await slots(a)).toContain(slot);
    });
  });

  describe('7 · renovación fallida, devolución, cancelación, restauración y fin de prueba', () => {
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
            .post(`${a.base}/staff`)
            .set(a.auth)
            .send({ displayName: 'X' })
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

    it('una seña devuelta queda registrada una sola vez y sale de la caja', async () => {
      const a = await createBusiness(http);
      await connectMercadoPago(a, 'cuenta-z');
      await http()
        .patch(`${a.base}/settings`)
        .set(a.auth)
        .send({ onlinePaymentMode: 'DEPOSIT' });
      const res = await http()
        .post(`/api/public/businesses/${a.slug}/bookings`)
        .send({
          serviceId: a.serviceId,
          staffId: a.staffId,
          startsAt: (await slots(a))[9],
          customer: {
            firstName: 'T',
            lastName: 'U',
            email: 't@e2e.test',
            phone: '1155550000',
          },
        });
      const pref = (res.body.payment.checkoutUrl as string).split('/').pop();
      const paid = await http()
        .post(`/api/dev/payments/preferences/${pref}/pay`)
        .send({ result: 'approved' });
      await sleep(300);
      const payment = await db.payment.findFirstOrThrow({
        where: { providerPaymentId: paid.body.paymentId },
      });
      expect(
        (
          await http()
            .post(`${a.base}/payments/${payment.id}/refund`)
            .set(a.auth)
        ).status,
      ).toBe(200);
      await sleep(300);
      expect(
        await db.paymentRefund.count({ where: { paymentId: payment.id } }),
      ).toBe(1);
      const moves = await db.cashMovement.findMany({
        where: { paymentId: payment.id },
      });
      expect(moves.map((m) => m.type).sort()).toEqual(['EXPENSE', 'INCOME']);
    });
  });

  describe('Marca, catálogo online y cuenta del turno', () => {
    // PNG de 1×1 px.
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    it('sube logo y banner y se ven en la página pública', async () => {
      const a = await createBusiness(http);
      const up = await http()
        .post(`${a.base}/media`)
        .set(a.auth)
        .send({ dataUrl: PNG });
      expect(up.status).toBe(201);
      const img = await http().get(`/api/public/media/${up.body.id}`);
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['cross-origin-resource-policy']).toBe('cross-origin');
      await http()
        .patch(`${a.base}/settings`)
        .set(a.auth)
        .send({
          logoUrl: up.body.url,
          bannerUrl: up.body.url,
          brandColor: '#1d4ed8',
        });
      const pub = await http().get(`/api/public/businesses/${a.slug}`);
      expect(pub.body.business).toMatchObject({
        logoUrl: up.body.url,
        bannerUrl: up.body.url,
        brandColor: '#1d4ed8',
      });
      expect(
        (
          await http()
            .post(`${a.base}/media`)
            .set(a.auth)
            .send({ dataUrl: 'data:text/html;base64,PGgxPg==' })
        ).status,
      ).toBe(400);
    });

    it('suma productos y servicios al turno, cobra el resto y descuenta stock', async () => {
      const a = await createBusiness(http);
      const branch = (
        await db.branch.findFirstOrThrow({ where: { businessId: a.id } })
      ).id;
      const product = (
        await http()
          .post(`${a.base}/inventory/products`)
          .set(a.auth)
          .send({ name: 'Cera', priceCents: 200000 })
      ).body;
      await http()
        .post(`${a.base}/inventory/movements`)
        .set(a.auth)
        .send({
          productId: product.id,
          branchId: branch,
          type: 'PURCHASE',
          quantity: 5,
        });
      const extra = (
        await http()
          .post(`${a.base}/services`)
          .set(a.auth)
          .send({ name: 'Barba', durationMinutes: 15, priceCents: 500000 })
      ).body;
      const booking = await book(a, (await slots(a))[3]);
      expect(booking.status).toBe(201);
      const b = `${a.base}/bookings/${booking.body.id}`;

      await http()
        .post(`${b}/items`)
        .set(a.auth)
        .send({ productId: product.id, quantity: 2 });
      const bill = await http()
        .post(`${b}/items`)
        .set(a.auth)
        .send({ serviceId: extra.id, quantity: 1 });
      // Corte 10.000 + 2 × Cera 2.000 + Barba 5.000
      expect(bill.body).toMatchObject({
        totalCents: 1900000,
        paidCents: 0,
        dueCents: 1900000,
      });

      // Paga 15.000 con posnet; el resto queda en su cuenta corriente.
      const paid = await http()
        .post(`${b}/checkout`)
        .set(a.auth)
        .send({ method: 'CARD', amountCents: 1500000 });
      expect(paid.status).toBe(200);
      expect(paid.body).toMatchObject({
        paidCents: 1500000,
        onAccountCents: 400000,
        dueCents: 0,
        status: 'COMPLETED',
      });
      const stock = await db.productStock.findFirstOrThrow({
        where: { productId: product.id },
      });
      expect(stock.quantity).toBe(3);
      expect(
        (
          await http()
            .post(`${b}/items`)
            .set(a.auth)
            .send({ productId: product.id, quantity: 1 })
        ).status,
      ).toBe(409);
    });

    it('catálogo online: pedido para retirar, cobro en el local y entrega', async () => {
      const a = await createBusiness(http);
      const branch = (
        await db.branch.findFirstOrThrow({ where: { businessId: a.id } })
      ).id;
      const product = (
        await http()
          .post(`${a.base}/inventory/products`)
          .set(a.auth)
          .send({
            name: 'Shampoo',
            priceCents: 800000,
            onlineAvailable: true,
            description: 'Para todo tipo de pelo',
          })
      ).body;
      await http()
        .post(`${a.base}/inventory/products`)
        .set(a.auth)
        .send({ name: 'Interno', priceCents: 100 });
      await http()
        .post(`${a.base}/inventory/movements`)
        .set(a.auth)
        .send({
          productId: product.id,
          branchId: branch,
          type: 'PURCHASE',
          quantity: 2,
        });

      const catalog = await http().get(
        `/api/public/businesses/${a.slug}/catalog`,
      );
      expect(catalog.body.products).toEqual([
        expect.objectContaining({
          name: 'Shampoo',
          inStock: true,
          description: 'Para todo tipo de pelo',
        }),
      ]);
      const customer = {
        firstName: 'Mia',
        lastName: 'R',
        email: `mia-${Date.now()}@e2e.test`,
        phone: '1155551111',
      };
      expect(
        (
          await http()
            .post(`/api/public/businesses/${a.slug}/orders`)
            .send({
              customer,
              items: [{ productId: product.id, quantity: 3 }],
              paymentMode: 'IN_STORE',
            })
        ).status,
      ).toBe(409);
      // Sin Mercado Pago conectado no se ofrece el pago online.
      expect(
        (
          await http()
            .post(`/api/public/businesses/${a.slug}/orders`)
            .send({
              customer,
              items: [{ productId: product.id, quantity: 1 }],
              paymentMode: 'ONLINE',
            })
        ).status,
      ).toBe(400);
      const placed = await http()
        .post(`/api/public/businesses/${a.slug}/orders`)
        .send({
          customer,
          items: [{ productId: product.id, quantity: 2 }],
          paymentMode: 'IN_STORE',
        });
      expect(placed.status).toBe(201);
      expect(
        (await http().get(`/api/public/orders/${placed.body.token}`)).body,
      ).toMatchObject({
        status: 'PLACED',
        totalCents: 1600000,
      });

      const order = (await http().get(`${a.base}/orders`).set(a.auth)).body[0];
      expect(
        (
          await http()
            .post(`${a.base}/orders/${order.id}/deliver`)
            .set(a.auth)
            .send({})
        ).status,
      ).toBe(409);
      expect(
        (
          await http()
            .post(`${a.base}/orders/${order.id}/pay`)
            .set(a.auth)
            .send({ method: 'TRANSFER' })
        ).body.status,
      ).toBe('PAID');
      expect(
        (
          await http()
            .post(`${a.base}/orders/${order.id}/deliver`)
            .set(a.auth)
            .send({})
        ).body.status,
      ).toBe('DELIVERED');
      const stock = await db.productStock.findFirstOrThrow({
        where: { productId: product.id },
      });
      expect(stock.quantity).toBe(0);
      const income = await db.cashMovement.findFirstOrThrow({
        where: { orderId: order.id },
      });
      expect(income).toMatchObject({
        method: 'TRANSFER',
        amountCents: 1600000,
      });
    });

    it('pedido pagado online con Mercado Pago queda pago y entra a la caja', async () => {
      const a = await createBusiness(http);
      await connectMercadoPago(a, `cuenta-cat-${Date.now()}`);
      const branch = (
        await db.branch.findFirstOrThrow({ where: { businessId: a.id } })
      ).id;
      const product = (
        await http()
          .post(`${a.base}/inventory/products`)
          .set(a.auth)
          .send({ name: 'Peine', priceCents: 300000, onlineAvailable: true })
      ).body;
      await http()
        .post(`${a.base}/inventory/movements`)
        .set(a.auth)
        .send({
          productId: product.id,
          branchId: branch,
          type: 'PURCHASE',
          quantity: 1,
        });
      expect(
        (await http().get(`/api/public/businesses/${a.slug}/catalog`)).body
          .onlinePayment,
      ).toBe(true);
      const placed = await http()
        .post(`/api/public/businesses/${a.slug}/orders`)
        .send({
          customer: {
            firstName: 'Leo',
            lastName: 'P',
            email: `leo-${Date.now()}@e2e.test`,
            phone: '1155552222',
          },
          items: [{ productId: product.id, quantity: 1 }],
          paymentMode: 'ONLINE',
        });
      expect(placed.status).toBe(201);
      const pref = (placed.body.checkoutUrl as string).split('/').pop();
      await http()
        .post(`/api/dev/payments/preferences/${pref}/pay`)
        .send({ result: 'approved' });
      await sleep(300);
      expect(
        (await http().get(`/api/public/orders/${placed.body.token}`)).body
          .status,
      ).toBe('PAID');
      const order = await db.order.findUniqueOrThrow({
        where: { publicToken: placed.body.token },
      });
      expect(
        await db.cashMovement.count({
          where: { orderId: order.id, method: 'MERCADOPAGO', type: 'INCOME' },
        }),
      ).toBe(1);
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
            .post(`${target.base}/staff`)
            .set(target.auth)
            .send({ displayName: 'X' })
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
      const shop = await createBusiness(http, 'pro');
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
      expect(byCode.pro.features).not.toContain('whatsapp');
      expect(byCode.pro.whatsappAddonPriceCents).toBe(1500000);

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
        message: 'Somos 12 sucursales',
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
          category: 'BEAUTY',
          ownerEmail: ownerEmail,
          branches: ['Centro', 'Palermo', 'Belgrano'],
          plan: {
            monthlyPriceCents: 25000000,
            yearlyPriceCents: 250000000,
            maxStaff: 60,
            maxMembers: 30,
            maxBranches: 12,
            maxResources: 50,
            features: ['bookings', 'public_portal', 'reminders', 'cash'],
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
        plan: { maxStaff: 60, maxBranches: 12, isCustom: true },
      });
      expect(
        await db.branch.count({
          where: { businessId: created.body.businessId },
        }),
      ).toBe(3);
      expect(
        (await db.salesLead.findUniqueOrThrow({ where: { id: lead.id } }))
          .status,
      ).toBe('WON');

      // Más sucursales que el plan: se rechaza.
      expect(
        (
          await http()
            .post('/api/admin/businesses')
            .set(admin.auth)
            .send({
              businessName: 'Otra',
              category: 'OTHER',
              ownerEmail: `otra-${ownerEmail}`,
              branches: ['A', 'B'],
              plan: {
                monthlyPriceCents: 0,
                yearlyPriceCents: 0,
                maxStaff: 1,
                maxMembers: 1,
                maxBranches: 1,
                maxResources: 0,
                features: [],
              },
              reason: 'Prueba de límites',
            })
        ).status,
      ).toBe(400);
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
      expect((await http().get(`${a.base}/bookings`)).status).toBe(401);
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
