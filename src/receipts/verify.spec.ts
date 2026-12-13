import { type CandidatePayment, verify } from './verify';
import { parseExtraction } from './readers/receipt-reader';

const at = (hhmm: string) => new Date(`2026-12-08T${hhmm}:00-03:00`);
const p = (
  id: string,
  amountCents: number,
  operationCode: string | null,
  time = '11:15',
  providerPaymentId: string | null = null,
): CandidatePayment => ({
  id,
  amountCents,
  operationCode,
  providerPaymentId,
  receivedAt: at(time),
});

describe('verify (antifraude de comprobantes)', () => {
  const payments = [
    p('a', 10_137, 'D0180219ABC123'),
    p('b', 10_000, null, '11:20', '1325669721'),
    p('c', 50_000, null, '11:00'),
    p('d', 50_000, null, '11:05'),
  ];

  it('coincide por código COELSA aunque la lectura confunda O con 0', () => {
    expect(
      verify(
        { operationCode: 'DO18O219ABC123', amountCents: 10_137, paidAt: null },
        payments,
        new Map(),
      ),
    ).toEqual({
      kind: 'matched',
      paymentId: 'a',
      method: 'RECEIPT_CODE',
    });
  });

  it('coincide por N.° de operación de Mercado Pago', () => {
    expect(
      verify(
        { operationCode: '1325669721', amountCents: 10_000, paidAt: null },
        payments,
        new Map(),
      ),
    ).toMatchObject({ kind: 'matched', paymentId: 'b' });
  });

  it('un código que no existe en la cuenta es un comprobante falso', () => {
    expect(
      verify(
        { operationCode: 'ZZZ999999999', amountCents: 10_137, paidAt: null },
        payments,
        new Map(),
      ),
    ).toEqual({ kind: 'not_found' });
  });

  it('mismo código pero otro importe: comprobante adulterado', () => {
    expect(
      verify(
        { operationCode: 'D0180219ABC123', amountCents: 99_999, paidAt: null },
        payments,
        new Map(),
      ),
    ).toEqual({ kind: 'amount_mismatch', paymentId: 'a' });
  });

  it('un pago ya respaldado por otro comprobante es reutilizado', () => {
    expect(
      verify(
        { operationCode: 'D0180219ABC123', amountCents: 10_137, paidAt: null },
        payments,
        new Map([['a', 'r1']]),
      ),
    ).toEqual({
      kind: 'reused',
      paymentId: 'a',
      otherReceiptId: 'r1',
    });
  });

  it('sin código busca por monto y hora; si hay dos candidatos decide una persona', () => {
    expect(
      verify(
        { operationCode: null, amountCents: 10_000, paidAt: at('11:25') },
        payments,
        new Map(),
      ),
    ).toMatchObject({
      kind: 'matched',
      paymentId: 'b',
      method: 'AMOUNT_AND_TIME',
    });
    expect(
      verify(
        { operationCode: null, amountCents: 50_000, paidAt: at('11:03') },
        payments,
        new Map(),
      ),
    ).toEqual({ kind: 'ambiguous', paymentIds: ['c', 'd'] });
    expect(
      verify(
        { operationCode: null, amountCents: 50_000, paidAt: at('11:03') },
        payments,
        new Map([['c', 'r9']]),
      ),
    ).toMatchObject({ kind: 'matched', paymentId: 'd' });
    expect(
      verify(
        { operationCode: null, amountCents: 50_000, paidAt: at('15:00') },
        payments,
        new Map(),
      ),
    ).toEqual({ kind: 'not_found' });
  });

  it('sin código ni importe no se puede verificar', () => {
    expect(
      verify(
        { operationCode: null, amountCents: null, paidAt: null },
        payments,
        new Map(),
      ),
    ).toEqual({ kind: 'unreadable' });
  });
});

describe('parseExtraction', () => {
  it('convierte la respuesta del modelo con hora argentina a UTC', () => {
    const e = parseExtraction({
      amount: 101.37,
      paidAt: '2026-12-08T11:15',
      operationCode: ' D0180219 ',
      payerTaxId: '20-12345678-6',
      confidence: 0.9,
    });
    expect(e).toMatchObject({
      isReceipt: true,
      amountCents: 10_137,
      operationCode: 'D0180219',
      payerTaxId: '20123456786',
      confidence: 0.9,
    });
    expect(e.paidAt?.toISOString()).toBe('2026-12-08T14:15:00.000Z');
  });

  it('una imagen que no es comprobante', () => {
    expect(parseExtraction({ isReceipt: false }).isReceipt).toBe(false);
    expect(parseExtraction(null).isReceipt).toBe(false);
  });
});
