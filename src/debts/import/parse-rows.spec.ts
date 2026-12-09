import { readFileSync } from 'fs';
import { join } from 'path';
import { detectHeader, parseRows } from './parse-rows';
import { parseCsv, readSheets } from './read-sheet';

const fixture = readFileSync(
  join(__dirname, '../../../test/fixtures/deudas-ejemplo.xlsx'),
);

describe('importación desde la planilla de ejemplo', () => {
  it('lee la hoja prolija sin avisos', async () => {
    const sheets = await readSheets('deudas.xlsx', fixture);
    const result = parseRows(sheets.find((s) => s.name === 'Plantilla')!.rows)!;
    expect(result.headerLine).toBe(1);
    expect(result.summary).toMatchObject({
      rows: 70,
      ok: 70,
      errors: 0,
      customers: 45,
    });
  });

  it('entiende la hoja desprolija de un distribuidor', async () => {
    const sheets = await readSheets('deudas.xlsx', fixture);
    const result = parseRows(
      sheets.find((s) => s.name === 'Cuenta corriente')!.rows,
      { defaultAreaCode: '362' },
    )!;
    expect(result.headerLine).toBe(4);
    expect(result.columns).toMatchObject({
      name: 'Razón social',
      amount: 'Monto',
      dueDate: 'Vence',
      status: 'Estado',
    });
    expect(result.summary.errors).toBe(0);
    // Las pagadas y la nota de crédito no se importan; la fila TOTAL ni aparece.
    const skipped = result.rows.filter((r) => r.status === 'skipped');
    expect(skipped.map((r) => r.issues.at(-1))).toEqual(
      expect.arrayContaining([
        'Figura como pagada: no se importa',
        'Importe negativo o cero (nota de crédito o pago): no se importa',
      ]),
    );
    expect(result.rows.some((r) => r.customerName === null)).toBe(false);
    // Todos los teléfonos quedan en formato WhatsApp y el mismo cliente en mayúsculas se unifica.
    const importable = result.rows.filter((r) => r.status !== 'skipped');
    expect(importable.every((r) => r.phone?.startsWith('549362'))).toBe(true);
    expect(
      importable.every((r) => r.customerName === r.customerName?.trim()),
    ).toBe(true);
    expect(result.summary.amountCents).toBe(208_725_000);
  });
});

describe('parseRows', () => {
  const header = ['Cliente', 'CUIT', 'Importe', 'Vencimiento'];

  it('no encuentra encabezados si falta el cliente o el importe', () => {
    expect(detectHeader([['Fecha', 'Detalle', 'Importe']])).toBeNull();
    expect(parseRows([['Cliente', 'Detalle', 'Fecha']])).toBeNull();
  });

  it('marca errores de importe, fecha y cliente', () => {
    const result = parseRows([
      header,
      ['Juan', '', 'mil pesos', '10/12/2026'],
      ['', '', '1000', '10/12/2026'],
      ['Ana', '', '1000', '40/12/2026'],
    ])!;
    expect(result.rows.map((r) => r.status)).toEqual([
      'error',
      'error',
      'error',
    ]);
    expect(result.rows[0].issues).toContain('Importe inválido');
    expect(result.rows[1].issues).toContain('Falta el cliente');
    expect(result.rows[2].issues).toContain('Vencimiento inválido');
  });

  it('salta filas repetidas dentro de la planilla', () => {
    const result = parseRows([
      header,
      ['Juan', '', '1000', '10/12/2026'],
      ['juan ', '', '$ 1.000', '10/12/2026'],
    ])!;
    expect(result.rows.map((r) => r.status)).toEqual(['ok', 'skipped']);
  });

  it('lee CSV con punto y coma y comillas', () => {
    const rows = parseCsv(
      '﻿Cliente;Importe;Detalle\r\n"Almacén ""El Sol""";"12.500,50";Pedido\r\n',
    );
    expect(rows[1]).toEqual(['Almacén "El Sol"', '12.500,50', 'Pedido']);
    const result = parseRows(rows)!;
    expect(result.rows[0].amountCents).toBe(1_250_050);
  });
});
