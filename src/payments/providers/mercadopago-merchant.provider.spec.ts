import { mapMpPayment } from './mercadopago-merchant.provider';

const base = {
  status: 'approved',
  currency_id: 'ARS',
  collector_id: 111,
  date_approved: '2026-12-08T10:15:00.000-04:00',
};

describe('mapMpPayment', () => {
  it('transferencia desde un banco: código COELSA y sin pagador (figura el dueño)', () => {
    const p = mapMpPayment({
      ...base,
      id: 9001,
      transaction_amount: 101.37,
      operation_type: 'account_fund',
      payment_method_id: 'cvu',
      point_of_interaction: { type: 'TRANSFER', sub_type: 'INTER_PSP' },
      transaction_details: { transaction_id: null, e2e_id: 'D0180219ABC123' },
      payer: { id: 111, first_name: 'Dueño', last_name: 'Cuenta' },
    });
    expect(p).toMatchObject({
      amountCents: 10_137,
      collectorId: '111',
      operationType: 'account_fund',
      channel: 'INTER_PSP',
      operationCode: 'D0180219ABC123',
      payer: null,
    });
    // La hora de Mercado Pago (-04:00) queda en UTC.
    expect(p.approvedAt?.toISOString()).toBe('2026-12-08T14:15:00.000Z');
  });

  it('pago entre cuentas de Mercado Pago: el código es el N.° de operación y hay pagador', () => {
    const p = mapMpPayment({
      ...base,
      id: 9002,
      transaction_amount: 100,
      operation_type: 'money_transfer',
      point_of_interaction: { type: 'TRANSFER', sub_type: 'INTRA_PSP' },
      payer: {
        id: 222,
        email: 'cliente@mail.com',
        first_name: 'Ana',
        last_name: 'Sosa',
        identification: { number: '27123456780' },
      },
    });
    expect(p).toMatchObject({
      operationCode: '9002',
      payer: {
        name: 'Ana Sosa',
        email: 'cliente@mail.com',
        taxId: '27123456780',
      },
    });
  });
});
