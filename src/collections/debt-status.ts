import { DebtStatus } from '@prisma/client';

/** Estado de una deuda según lo imputado. Una cancelada no cambia. */
export function debtStatusFor(
  current: DebtStatus,
  expectedCents: number,
  paidCents: number,
): DebtStatus {
  if (current === 'CANCELED') return current;
  if (paidCents <= 0) return 'OPEN';
  return paidCents >= expectedCents ? 'PAID' : 'PARTIAL';
}

/** Vencida: no está pagada ni cancelada y su vencimiento ya pasó. */
export function isOverdue(
  debt: { status: DebtStatus; dueDate: Date },
  today: Date,
): boolean {
  return (
    (debt.status === 'OPEN' || debt.status === 'PARTIAL') &&
    debt.dueDate.getTime() < today.getTime()
  );
}
