import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { createBusiness, startApp, TestBusiness } from './app';

describe('Robustez para el piloto', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let business: TestBusiness;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    business = await createBusiness(http);
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  it('rechaza contraseñas que bcrypt truncaría y nombres vacíos', async () => {
    for (const patch of [{ password: '😀'.repeat(19) }, { firstName: '   ' }]) {
      const response = await http()
        .post('/api/auth/register')
        .send({
          email: `invalid-${Date.now()}@e2e.test`,
          password: 'password123',
          firstName: 'Nombre',
          lastName: 'Apellido',
          businessName: 'Empresa',
          ...patch,
        });
      expect(response.status).toBe(400);
    }
  });

  it('rechaza contenido que declara ser imagen sin una firma de imagen válida', async () => {
    const response = await http()
      .post(`${business.base}/media`)
      .set(business.auth)
      .send({
        dataUrl: `data:image/png;base64,${Buffer.from('<html>fake</html>').toString('base64')}`,
      });
    expect(response.status).toBe(400);
    expect(
      await db.mediaAsset.count({ where: { businessId: business.id } }),
    ).toBe(0);
  });
});
