import { Prisma } from '@prisma/client';

const OVERLAP_CONSTRAINTS = [
  'booking_staff_no_overlap',
  'booking_resource_no_overlap',
];

/**
 * Detecta la violación de las exclusion constraints de Postgres (SQLSTATE 23P01)
 * que impiden dos reservas activas superpuestas para el mismo profesional o recurso.
 */
export function isOverlapViolation(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) &&
    !(error instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return false;
  }
  const text = `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? '')}`;
  return (
    text.includes('23P01') || OVERLAP_CONSTRAINTS.some((c) => text.includes(c))
  );
}
