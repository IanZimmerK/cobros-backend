import { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { createBusiness, startApp, TestBusiness } from './app';

const fixture = readFileSync(join(__dirname, 'fixtures/deudas-ejemplo.xlsx'));

describe('Importación de deudas desde Excel', () => {
  let app: NestExpressApplication;
  let db: PrismaClient;
  let http: () => ReturnType<typeof request>;
  let a: TestBusiness;

  beforeAll(async () => {
    ({ app, db, http } = await startApp());
    a = await createBusiness(http);
  });
  afterAll(async () => {
    await db?.$disconnect();
    await app?.close();
  });

  const preview = (sheet?: string) =>
    http()
      .post(`${a.base}/debts/import/preview`)
      .set(a.auth)
      .send({
        fileName: 'deudas-ejemplo.xlsx',
        contentBase64: fixture.toString('base64'),
        defaultAreaCode: '362',
        ...(sheet && { sheet }),
      });

  type Row = {
    line: number;
    status: string;
    customerName: string;
    contactName: string | null;
    taxId: string | null;
    phone: string | null;
    concept: string;
    externalRef: string | null;
    issuedAt: string | null;
    dueDate: string | null;
    amountCents: number;
    notes: string | null;
  };
  const toConfirm = (rows: Row[]) =>
    rows
      .filter((r) => r.status === 'ok' || r.status === 'warning')
      .map((r) =>
        Object.fromEntries(
          Object.entries(r).filter(
            ([k, v]) => v !== null && k !== 'issues' && k !== 'status',
          ),
        ),
      );

  it('la vista previa reconoce las hojas y no guarda nada', async () => {
    const res = await preview().expect(200);
    expect(res.body.sheets).toEqual(['Léeme', 'Plantilla', 'Cuenta corriente']);
    expect(res.body.sheet).toBe('Plantilla');
    expect(res.body.summary).toMatchObject({
      ok: 70,
      errors: 0,
      customers: 45,
    });
    expect(await db.debt.count({ where: { businessId: a.id } })).toBe(0);
  });

  it('importa la hoja desprolija y no duplica al reimportar', async () => {
    const pre = await preview('Cuenta corriente').expect(200);
    const rows = toConfirm(pre.body.rows);
    const first = await http()
      .post(`${a.base}/debts/import`)
      .set(a.auth)
      .send({ rows, defaultTermDays: 15 })
      .expect(201);
    expect(first.body).toMatchObject({
      debtsCreated: rows.length,
      errors: 0,
      customersCreated: pre.body.summary.customers,
    });

    const debts = await db.debt.findMany({ where: { businessId: a.id } });
    expect(debts.every((d) => d.source === 'IMPORT')).toBe(true);
    expect(new Set(debts.map((d) => d.expectedCents)).size).toBe(debts.length);
    const sum = debts.reduce((acc, d) => acc + d.amountCents, 0);
    expect(sum).toBe(pre.body.summary.amountCents);

    const again = await http()
      .post(`${a.base}/debts/import`)
      .set(a.auth)
      .send({ rows })
      .expect(201);
    expect(again.body).toMatchObject({
      debtsCreated: 0,
      duplicates: rows.length,
      customersCreated: 0,
    });
  });

  it('rechaza un archivo que no es una planilla', async () => {
    await http()
      .post(`${a.base}/debts/import/preview`)
      .set(a.auth)
      .send({
        fileName: 'foto.xlsx',
        contentBase64: Buffer.from('PK\u0003\u0004no es un zip').toString(
          'base64',
        ),
      })
      .expect(400);
  });
});
