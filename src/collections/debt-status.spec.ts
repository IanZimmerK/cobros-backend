import { debtStatusFor, isOverdue } from './debt-status';

describe('debtStatusFor', () => {
  it('sin pagos queda abierta, con pagos parciales parcial y completa pagada', () => {
    expect(debtStatusFor('OPEN', 10_001, 0)).toBe('OPEN');
    expect(debtStatusFor('OPEN', 10_001, 5_000)).toBe('PARTIAL');
    expect(debtStatusFor('PARTIAL', 10_001, 10_001)).toBe('PAID');
  });

  it('vuelve a abierta si se deshacen las imputaciones', () => {
    expect(debtStatusFor('PAID', 10_001, 0)).toBe('OPEN');
  });

  it('una deuda cancelada no cambia', () => {
    expect(debtStatusFor('CANCELED', 10_001, 10_001)).toBe('CANCELED');
  });
});

describe('isOverdue', () => {
  const today = new Date('2026-12-10T00:00:00Z');
  it('solo las abiertas o parciales con vencimiento pasado', () => {
    const due = new Date('2026-12-09T00:00:00Z');
    expect(isOverdue({ status: 'OPEN', dueDate: due }, today)).toBe(true);
    expect(isOverdue({ status: 'PARTIAL', dueDate: due }, today)).toBe(true);
    expect(isOverdue({ status: 'PAID', dueDate: due }, today)).toBe(false);
    expect(isOverdue({ status: 'OPEN', dueDate: today }, today)).toBe(false);
  });
});
