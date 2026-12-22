import type { FollowupDto } from './dto/followup.dto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/customer.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  private async followupFilter(businessId: string, id: string) {
    if (
      !(await this.prisma.customer.findFirst({
        where: { businessId, id },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Cliente inexistente');
    return {
      businessId,
      entity: 'customer',
      entityId: id,
      action: 'customer.followup',
    };
  }
  async followups(businessId: string, id: string) {
    return this.prisma.auditLog.findMany({
      where: await this.followupFilter(businessId, id),
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, createdAt: true, metadata: true },
    });
  }
  async record(
    businessId: string,
    id: string,
    userId: string,
    dto: FollowupDto,
  ) {
    return this.prisma.auditLog.create({
      data: {
        ...(await this.followupFilter(businessId, id)),
        userId,
        metadata: {
          kind: dto.kind,
          note: dto.note.trim(),
          promisedOn: dto.kind === 'promise' ? dto.promisedOn : null,
        },
      },
      select: { id: true, createdAt: true, metadata: true },
    });
  }
  async onboarding(businessId: string) {
    const query = { where: { businessId }, select: { id: true } };
    const [customer, debt, payment] = await Promise.all([
      this.prisma.customer.findFirst(query),
      this.prisma.debt.findFirst(query),
      this.prisma.payment.findFirst({
        ...query,
        where: {
          businessId,
          allocatedCents: { gt: 0 },
          matchStatus: { not: 'IGNORED' },
        },
      }),
    ]);
    return {
      hasCustomer: !!customer,
      hasDebt: !!debt,
      hasPayment: !!payment,
    };
  }

  private async calendar(businessId: string) {
    const { timezone } = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { timezone: true },
    });
    const today = new Date(
      new Date().toLocaleDateString('en-CA', { timeZone: timezone }) +
        'T00:00:00Z',
    );
    return { today, timezone };
  }

  async overview(businessId: string) {
    const { today, timezone } = await this.calendar(businessId);
    const open: Prisma.DebtWhereInput = {
      businessId,
      status: { in: ['OPEN', 'PARTIAL'] },
    };
    const start = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1),
    );
    const week = new Date(today.getTime() - 6 * 86400000);
    const customer = { select: { id: true, firstName: true, lastName: true } };
    const [
      series,
      top,
      upcoming,
      recent,
      payments,
      receipts,
      overdue,
      total,
      paymentCount,
    ] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; cents: number }[]>`
        SELECT to_char(("receivedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day,
               sum("allocatedCents")::float8 AS cents
        FROM "Payment" WHERE "businessId" = ${businessId} AND "matchStatus" != 'IGNORED'
          AND "receivedAt" >= ${new Date(start.getTime() - 86400000)} AND "receivedAt" <= now() AT TIME ZONE 'UTC'
          AND "allocatedCents" > 0 GROUP BY 1`,
      this.prisma.$queryRaw<
        { id: string; firstName: string; lastName: string; cents: number }[]
      >`
        SELECT c.id, c."firstName", c."lastName", sum(d."expectedCents" - d."paidCents")::float8 AS cents
        FROM "Debt" d JOIN "Customer" c ON c.id = d."customerId" AND c."businessId" = d."businessId"
        WHERE d."businessId" = ${businessId} AND d.status IN ('OPEN','PARTIAL')
        GROUP BY c.id ORDER BY cents DESC, c.id LIMIT 5`,
      this.prisma.debt.findMany({
        where: { ...open, dueDate: { gte: today } },
        orderBy: { dueDate: 'asc' },
        take: 5,
        select: {
          id: true,
          concept: true,
          dueDate: true,
          customer,
          expectedCents: true,
          paidCents: true,
        },
      }),
      this.prisma.payment.findMany({
        where: { businessId, matchStatus: { not: 'IGNORED' } },
        orderBy: { receivedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          receivedAt: true,
          customer,
          amountCents: true,
          allocatedCents: true,
        },
      }),
      this.prisma.payment.count({
        where: { businessId, matchStatus: { in: ['PARTIAL', 'UNMATCHED'] } },
      }),
      this.prisma.receipt.count({
        where: {
          businessId,
          status: { in: ['NEEDS_REVIEW', 'FAKE', 'REUSED'] },
        },
      }),
      this.prisma.debt.aggregate({
        where: { ...open, dueDate: { lt: today } },
        _count: true,
        _sum: { expectedCents: true, paidCents: true },
      }),
      this.prisma.debt.aggregate({
        where: open,
        _sum: { expectedCents: true, paidCents: true },
      }),
      this.prisma.payment.count({
        where: {
          businessId,
          allocatedCents: { gt: 0 },
          matchStatus: { not: 'IGNORED' },
        },
      }),
    ]);
    const months = Array.from({ length: 6 }, (_, i) => {
      const month = new Date(
        Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1),
      )
        .toISOString()
        .slice(0, 7);
      return {
        month,
        cents: series.reduce(
          (n, r) => n + (r.day.startsWith(month) ? r.cents : 0),
          0,
        ),
      };
    });
    return {
      months,
      top,
      upcoming,
      recent,
      payments,
      receipts,
      paymentCount,
      week: series.reduce(
        (n, r) => n + (r.day >= week.toISOString().slice(0, 10) ? r.cents : 0),
        0,
      ),
      overdue: overdue._count,
      overdueCents:
        (overdue._sum.expectedCents ?? 0) - (overdue._sum.paidCents ?? 0),
      openCents: (total._sum.expectedCents ?? 0) - (total._sum.paidCents ?? 0),
    };
  }

  async activity(businessId: string, customerId: string) {
    await this.detail(businessId, customerId);
    const [debts, allocations] = await Promise.all([
      this.prisma.debt.findMany({
        where: { businessId, customerId },

        orderBy: { issuedAt: 'desc' },
      }),
      this.prisma.allocation.findMany({
        where: {
          businessId,
          debt: { businessId, customerId },
          payment: { businessId },
        },
        select: {
          id: true,
          amountCents: true,
          reversedAt: true,
          debt: { select: { concept: true } },
          payment: { select: { receivedAt: true } },
        },
      }),
    ]);
    return { debts, allocations };
  }

  async search(businessId: string, q?: string, balance?: string, offset = 0) {
    const contains = q?.trim();
    const open: Prisma.DebtWhereInput = {
      businessId,
      status: { in: ['OPEN', 'PARTIAL'] },
    };
    const today = balance
      ? (await this.calendar(businessId)).today
      : new Date();
    const digits = contains?.replace(/\D/g, '');
    const rows = await this.prisma.customer.findMany({
      where: {
        businessId,
        ...(contains && {
          OR: [
            ...['firstName', 'lastName', 'email', 'phone', 'taxId'].map(
              (field) => ({
                [field]: { contains, mode: Prisma.QueryMode.insensitive },
              }),
            ),
            ...(digits && !/[a-z]/i.test(contains)
              ? [
                  { taxId: { contains: digits } },
                  { phone: { contains: digits } },
                ]
              : []),
            {
              AND: contains
                .split(/\s+/)
                .slice(0, 10)
                .map((word) => ({
                  OR: [
                    {
                      firstName: {
                        contains: word,
                        mode: Prisma.QueryMode.insensitive,
                      },
                    },
                    {
                      lastName: {
                        contains: word,
                        mode: Prisma.QueryMode.insensitive,
                      },
                    },
                  ],
                })),
            },
          ],
        }),
        ...(balance === 'clear' && { debts: { none: open } }),
        ...(balance === 'open' && { debts: { some: open } }),
        ...(balance === 'late' && {
          debts: { some: { ...open, dueDate: { lt: today } } },
        }),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      take: balance ? 51 : 50,
      skip: offset,
      include: {
        debts: balance
          ? {
              where: open,
              select: { expectedCents: true, paidCents: true, dueDate: true },
            }
          : false,
      },
    });
    if (!balance) return rows;
    return rows.map(({ debts, ...row }) => ({
      ...row,
      balanceCents: debts.reduce(
        (n, d) => n + d.expectedCents - d.paidCents,
        0,
      ),
      late: debts.some((d) => d.dueDate < today),
    }));
  }

  /** Ficha del cliente. Las deudas y pagos se suman con el módulo de cobranza. */
  async detail(businessId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, businessId },
    });
    if (!customer) throw new NotFoundException('Cliente inexistente');
    return customer;
  }

  async create(businessId: string, dto: CreateCustomerDto) {
    const email = dto.email?.toLowerCase();
    await this.assertEmailFree(businessId, email);
    return this.prisma.customer.create({
      data: { ...dto, lastName: dto.lastName ?? '', email, businessId },
    });
  }

  async update(businessId: string, id: string, dto: UpdateCustomerDto) {
    const found = await this.prisma.customer.count({
      where: { id, businessId },
    });
    if (!found) throw new NotFoundException('Cliente inexistente');
    const email = dto.email?.toLowerCase();
    await this.assertEmailFree(businessId, email, id);
    return this.prisma.customer.update({
      where: { id },
      data: { ...dto, ...(email && { email }) },
    });
  }

  private async assertEmailFree(
    businessId: string,
    email: string | undefined,
    exceptId?: string,
  ) {
    if (!email) return;
    const existing = await this.prisma.customer.findUnique({
      where: { businessId_email: { businessId, email } },
    });
    if (existing && existing.id !== exceptId) {
      throw new ConflictException('Ya existe un cliente con ese email');
    }
  }
}
