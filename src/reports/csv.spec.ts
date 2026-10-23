import { csvMoney, toCsv } from './csv';

describe('toCsv', () => {
  it('usa ; y escapa comillas y separadores', () => {
    const csv = toCsv(
      ['Nombre', 'Nota'],
      [
        ['Ana', 'dijo "hola"; chau'],
        ['Beto', null],
      ],
    );
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Nombre;Nota',
      'Ana;"dijo ""hola""; chau"',
      'Beto;',
    ]);
  });

  it('formatea montos con coma decimal', () => {
    expect(csvMoney(1234550)).toBe('12345,50');
  });
});
