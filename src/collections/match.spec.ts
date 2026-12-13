import { exactMatch, looksLikeSale, suggest, type OpenDebt } from './match';

const debt = (
  id: string,
  customerId: string,
  expectedCents: number,
  paidCents = 0,
  due = '2026-12-01',
): OpenDebt => ({
  id,
  customerId,
  expectedCents,
  paidCents,
  dueDate: new Date(`${due}T00:00:00Z`),
});

describe('exactMatch', () => {
  it('imputa solo cuando hay una única deuda con ese saldo', () => {
    const debts = [debt('a', 'c1', 5_000_001), debt('b', 'c2', 5_000_002)];
    expect(exactMatch(5_000_002, debts)?.id).toBe('b');
    expect(exactMatch(5_000_000, debts)).toBeNull();
  });

  it('usa el saldo de las deudas con pagos parciales', () => {
    expect(
      exactMatch(3_000_001, [debt('a', 'c1', 5_000_001, 2_000_000)])?.id,
    ).toBe('a');
  });

  it('no imputa si dos deudas tienen el mismo saldo', () => {
    const debts = [
      debt('a', 'c1', 5_000_001, 1_000_000),
      debt('b', 'c2', 4_000_001),
    ];
    expect(exactMatch(4_000_001, debts)).toBeNull();
  });
});

describe('suggest', () => {
  it('sugiere la deuda cuando el cliente pagó sin los centavos', () => {
    const s = suggest(5_000_000, [
      debt('a', 'c1', 5_000_037),
      debt('b', 'c2', 9_000_001),
    ]);
    expect(s[0]).toMatchObject({
      debtIds: ['a'],
      reason: 'rounded',
      diffCents: -37,
    });
  });

  it('sugiere varias deudas del mismo cliente que suman el pago', () => {
    const s = suggest(3_000_000, [
      debt('a', 'c1', 1_000_001, 0, '2026-11-01'),
      debt('b', 'c1', 2_000_002, 0, '2026-11-15'),
      debt('c', 'c2', 7_000_001),
    ]);
    expect(s.find((x) => x.reason === 'customer_total')).toMatchObject({
      debtIds: ['a', 'b'],
      customerId: 'c1',
    });
  });

  it('pone primero las deudas del cliente que pagó', () => {
    const s = suggest(
      1_000_000,
      [debt('a', 'c1', 1_000_001), debt('b', 'c2', 9_999_999)],
      ['c2'],
    );
    expect(s[0]).toMatchObject({ debtIds: ['b'], reason: 'same_customer' });
  });

  it('no repite la misma deuda con distintos motivos', () => {
    const s = suggest(5_000_000, [debt('a', 'c1', 5_000_037)], ['c1']);
    expect(s).toHaveLength(1);
  });
});

describe('looksLikeSale', () => {
  it('las transferencias son cobros; Point y QR, ventas', () => {
    expect(looksLikeSale('account_fund', 'INTER_PSP')).toBe(false);
    expect(looksLikeSale('money_transfer', 'INTRA_PSP')).toBe(false);
    expect(looksLikeSale('regular_payment', 'POINT')).toBe(true);
  });
});
