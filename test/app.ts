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

/** Registra un negocio con su dueño y devuelve el token y la ruta base del panel. */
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
  return {
    id: business.id,
    slug: business.slug,
    email,
    token,
    auth,
    base,
  };
}

export type TestBusiness = Awaited<ReturnType<typeof createBusiness>>;

const TZ = 'America/Argentina/Buenos_Aires';
export const localDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(
    new Date(Date.now() + offset * 864e5),
  );
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
