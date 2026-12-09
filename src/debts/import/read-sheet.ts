import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

export interface Sheet {
  name: string;
  rows: unknown[][];
}

export const MAX_IMPORT_ROWS = 5000;

/** Valor plano de una celda de ExcelJS (fórmulas por su resultado, texto enriquecido unido). */
function cellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value !== 'object') return value;
  if ('result' in value) return cellValue(value.result);
  if ('richText' in value) return value.richText.map((r) => r.text).join('');
  if ('text' in value) return value.text;
  if ('error' in value) return null;
  return null;
}

/** Lee todas las hojas de un .xlsx o un .csv como matrices de valores. */
export async function readSheets(
  fileName: string,
  data: Buffer,
): Promise<Sheet[]> {
  if (/\.csv$/i.test(fileName) || !isZip(data))
    return [{ name: 'CSV', rows: parseCsv(data.toString('utf8')) }];
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException(
      'No pudimos leer el archivo. Guardalo como Excel (.xlsx) o CSV y probá de nuevo.',
    );
  }
  return wb.worksheets
    .filter((ws) => ws.state === 'visible')
    .map((ws) => {
      const rows: unknown[][] = [];
      const last = Math.min(ws.rowCount, MAX_IMPORT_ROWS + 50);
      for (let r = 1; r <= last; r++) {
        const row = ws.getRow(r);
        const values: unknown[] = [];
        for (let c = 1; c <= Math.min(ws.columnCount, 40); c++)
          values.push(cellValue(row.getCell(c).value));
        rows.push(values);
      }
      return { name: ws.name, rows };
    });
}

const isZip = (b: Buffer) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

/** CSV con coma o punto y coma (el Excel en español guarda con punto y coma). */
export function parseCsv(input: string): string[][] {
  const textIn = input.replace(/^\uFEFF/, '');
  const firstLine = textIn.split(/\r?\n/, 1)[0] ?? '';
  const delimiter =
    (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length
      ? ';'
      : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i];
    if (quoted) {
      if (ch === '"' && textIn[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && textIn[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_IMPORT_ROWS + 50) break;
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
