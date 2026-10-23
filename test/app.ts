import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { E2E_PORT } from './setup-env';

/** Levanta la API real (con los simuladores de cobro) sobre la base de pruebas (entorno en setup-env.ts). */
export async function startApp() {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  configureApp(app);
  // Escucha en un puerto real: los simuladores notifican los webhooks por HTTP.
  await app.listen(E2E_PORT, '127.0.0.1');
  const db = new PrismaClient({
    datasources: { db: { url: process.env.E2E_DATABASE_URL } },
  });
  return { app, db, http: () => request(app.getHttpServer()) };
}

let seq = 0;
const run = Date.now().toString(36);

/** Registra un negocio con un profesional, un servicio y horario de 0 a 24 todos los días. */
export async function createBusiness(
  http: () => request.Agent | ReturnType<typeof request>,
  plan: 'starter' | 'pro' | 'business' = 'business',
) {
  const n = ++seq;
  const email = `owner${n}+${run}@e2e.test`;
  const reg = await (http() as ReturnType<typeof request>)
    .post('/api/auth/register')
    .send({
      email,
      password: 'secreta123',
      firstName: 'Dueño',
      lastName: `N${n}`,
      businessName: `Negocio ${n} ${run}`,
      planCode: plan,
    });
  if (reg.status !== 201)
    throw new Error(`registro falló: ${JSON.stringify(reg.body)}`);
  const token = reg.body.accessToken as string;
  const business = reg.body.user.memberships[0].business as {
    id: string;
    slug: string;
  };
  const auth = { Authorization: `Bearer ${token}` };
  const base = `/api/businesses/${business.id}`;
  const h = () => http() as ReturnType<typeof request>;
  const staff = (
    await h().post(`${base}/staff`).set(auth).send({ displayName: 'Ana' })
  ).body as { id: string };
  const service = (
    await h().post(`${base}/services`).set(auth).send({
      name: 'Corte',
      durationMinutes: 60,
      priceCents: 1000000,
      depositCents: 300000,
    })
  ).body as { id: string };
  await h()
    .put(`${base}/availability-rules`)
    .set(auth)
    .send({
      staffId: staff.id,
      rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        startMinute: 0,
        endMinute: 1440,
      })),
    });
  await h().patch(`${base}/settings`).set(auth).send({ minAdvanceMinutes: 0 });
  return {
    id: business.id,
    slug: business.slug,
    email,
    token,
    auth,
    base,
    staffId: staff.id,
    serviceId: service.id,
  };
}

export type TestBusiness = Awaited<ReturnType<typeof createBusiness>>;

const TZ = 'America/Argentina/Buenos_Aires';
export const localDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(
    new Date(Date.now() + offset * 864e5),
  );
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
