import { expectedCash, totalsByMethod } from './cash.service';

const m = (
  type: 'INCOME' | 'EXPENSE',
  method: 'CASH' | 'CARD' | 'MERCADOPAGO',
  amountCents: number,
) => ({
  type,
  method,
  amountCents,
});

describe('arqueo de caja', () => {
  const movements = [
    m('INCOME', 'CASH', 500000),
    m('INCOME', 'CARD', 800000),
    m('EXPENSE', 'CASH', 120000),
    m('INCOME', 'MERCADOPAGO', 300000),
  ];

  it('el efectivo esperado solo cuenta movimientos en efectivo', () => {
    expect(expectedCash(100000, movements)).toBe(100000 + 500000 - 120000);
  });

  it('totaliza por medio de pago', () => {
    expect(totalsByMethod(movements)).toEqual({
      CASH: 380000,
      CARD: 800000,
      MERCADOPAGO: 300000,
    });
  });
});
