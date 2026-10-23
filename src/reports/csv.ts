/** CSV compatible con Excel en español: separador ";", BOM UTF-8 y comillas cuando hace falta. */
export function toCsv(
  headers: string[],
  rows: (string | number | null)[][],
): string {
  const cell = (v: string | number | null) => {
    const s = v === null ? '' : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (
    '﻿' + [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
  );
}

/** Montos en pesos con coma decimal (como los espera Excel en es-AR). */
export const csvMoney = (cents: number) =>
  (cents / 100).toFixed(2).replace('.', ',');
