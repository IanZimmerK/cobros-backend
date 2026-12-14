import {
  TEMPLATES,
  ownerDigestEmail,
  ownerDigestMessage,
  ownerPaymentMessage,
  receiptMessage,
  reminderMessage,
} from './templates';
import { daysFromDue, localHour, reminderOffsetToday } from './schedule';

const due = new Date('2026-12-15T00:00:00Z');

describe('plantillas de cobranza', () => {
  it('recordatorio previo con fecha, monto exacto y alias', () => {
    const m = reminderMessage({
      customerName: 'José Fernández',
      businessName: 'El Galpón',
      balanceCents: 5_000_001,
      dueDate: due,
      offsetDays: -3,
      alias: 'galpon.mp',
    });
    expect(m.template).toBe('recordatorio_vencimiento');
    expect(m.body).toBe(
      'Hola José, te recordamos que el 15/12 vence tu saldo con El Galpón por $50.000,01. Podés transferir ese monto exacto al alias galpon.mp. Si ya pagaste, ignorá este mensaje.',
    );
  });

  it('el día del vencimiento dice "hoy" y después avisa los días de atraso', () => {
    const base = {
      customerName: 'Ana',
      businessName: 'X',
      balanceCents: 100,
      dueDate: due,
      alias: null,
    };
    expect(reminderMessage({ ...base, offsetDays: 0 }).params[1]).toBe('hoy');
    const late = reminderMessage({ ...base, offsetDays: 7 });
    expect(late.template).toBe('saldo_vencido');
    expect(late.params[3]).toBe('7');
    expect(late.params[4]).toBe('de siempre');
  });

  it('cada plantilla recibe tantos parámetros como variables tiene', () => {
    const count = (t: keyof typeof TEMPLATES) =>
      (TEMPLATES[t].match(/\{\{\d+\}\}/g) ?? []).length;
    const msgs = [
      reminderMessage({
        customerName: 'A',
        businessName: 'B',
        balanceCents: 1,
        dueDate: due,
        offsetDays: -1,
        alias: 'x',
      }),
      reminderMessage({
        customerName: 'A',
        businessName: 'B',
        balanceCents: 1,
        dueDate: due,
        offsetDays: 2,
        alias: 'x',
      }),
      receiptMessage({
        customerName: 'A',
        businessName: 'B',
        paidCents: 1,
        pendingCents: 0,
      }),
      ownerPaymentMessage({
        customerName: 'A',
        paidCents: 1,
        concepts: ['a', 'b', 'c', 'd', 'e'],
      }),
      ownerDigestMessage({
        dueTodayCount: 1,
        dueTodayCents: 1,
        overdueCount: 0,
        overdueCents: 0,
        pendingPayments: 2,
      }),
    ];
    for (const m of msgs) {
      expect(m.params).toHaveLength(count(m.template));
      expect(m.body).not.toMatch(/\{\{/);
      expect(m.params.every((p) => p && !/\n/.test(p))).toBe(true);
    }
    expect(msgs[3].params[2]).toBe('a, b, c y 2 más');
  });
});

describe('calendario de recordatorios', () => {
  it('cuenta días respecto del vencimiento', () => {
    expect(daysFromDue(due, new Date('2026-12-12T00:00:00Z'))).toBe(-3);
    expect(daysFromDue(due, new Date('2026-12-22T00:00:00Z'))).toBe(7);
  });

  it('solo toca recordatorio los días configurados', () => {
    const offsets = [-3, 0, 3, 7];
    expect(
      reminderOffsetToday(due, new Date('2026-12-12T00:00:00Z'), offsets),
    ).toBe(-3);
    expect(
      reminderOffsetToday(due, new Date('2026-12-13T00:00:00Z'), offsets),
    ).toBeNull();
  });

  it('calcula la hora local del negocio', () => {
    expect(
      localHour(
        'America/Argentina/Buenos_Aires',
        new Date('2026-12-11T13:30:00Z'),
      ),
    ).toBe(10);
  });
});

describe('ownerDigestEmail', () => {
  it('arma asunto y texto con los totales', () => {
    const e = ownerDigestEmail(
      'El Galpón',
      {
        dueTodayCount: 1,
        dueTodayCents: 5000001,
        overdueCount: 2,
        overdueCents: 100,
        pendingPayments: 3,
      },
      'https://app/panel/b/deudas',
    );
    expect(e.subject).toBe('Resumen de hoy · El Galpón');
    expect(e.body).toContain('Vencen hoy: 1 deuda por $50.000,01.');
    expect(e.body).toContain('Vencidas: 2 deudas por $1,00.');
    expect(e.body).toContain('Ingresos por revisar: 3.');
    expect(e.body).toContain('https://app/panel/b/deudas');
  });
});
