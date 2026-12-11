import { Injectable } from '@nestjs/common';
import { todayIn } from '../debts/debts.service';
import { PrismaService } from '../prisma/prisma.service';
import { type CustomerScore, project, scoreFor } from './score';

const OPEN = ['OPEN', 'PARTIAL'] as const;
/** Historial que cuenta para el puntaje: el último año. */
const HISTORY_MS = 365 * 86_400_000;

@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Puntaje de todos los clientes del negocio (o de uno). */
  async scores(businessId: string, customerId?: string) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const today = todayIn(business.timezone);
    const where = { businessId, ...(customerId && { customerId }) };
    const [paid, open] = await Promise.all([
      this.prisma.debt.findMany({
        where: {
          ...where,
          status: 'PAID',
          paidAt: { not: null, gte: new Date(Date.now() - HISTORY_MS) },
        },
        select: { customerId: true, dueDate: true, paidAt: true },
      }),
      this.prisma.debt.findMany({
        where: { ...where, status: { in: [...OPEN] } },
        select: {
          id: true,
          customerId: true,
          dueDate: true,
          expectedCents: true,
          paidCents: true,
        },
      }),
    ]);
    const ids = new Set([
      ...paid.map((d) => d.customerId),
      ...open.map((d) => d.customerId),
    ]);
    if (customerId) ids.add(customerId);
    const scores = new Map<string, CustomerScore>();
    for (const id of ids)
      scores.set(
        id,
        scoreFor(
          paid
            .filter((d) => d.customerId === id)
            .map((d) => ({ dueDate: d.dueDate, paidAt: d.paidAt! })),
          open.filter((d) => d.customerId === id && d.dueDate < today),
          today,
        ),
      );
    return { scores, open, today };
  }

  async scoreList(businessId: string) {
    const { scores } = await this.scores(businessId);
    return [...scores].map(([customerId, s]) => ({ customerId, ...s }));
  }

  async customerScore(businessId: string, customerId: string) {
    const { scores } = await this.scores(businessId, customerId);
    return { customerId, ...scores.get(customerId)! };
  }

  /** Proyección de cobros a 7, 15 y 30 días, y los clientes que más pesan. */
  async projection(businessId: string) {
    const { scores, open, today } = await this.scores(businessId);
    const debts = open.map((d) => ({
      id: d.id,
      customerId: d.customerId,
      dueDate: d.dueDate,
      balanceCents: d.expectedCents - d.paidCents,
    }));
    const byLevel = { cumplidor: 0, se_atrasa: 0, nuevo: 0, moroso: 0 };
    for (const d of debts)
      byLevel[(scores.get(d.customerId) ?? scoreFor([], [], today)).level] +=
        d.balanceCents;
    return { ...project(debts, scores, today), openByLevel: byLevel };
  }
}
