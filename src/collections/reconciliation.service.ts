import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AllocationMethod,
  Payment,
  PaymentMatchStatus,
  Prisma,
} from '@prisma/client';
import type { MerchantPayment } from '../payments/providers/merchant-provider';
import { PrismaService } from '../prisma/prisma.service';
import { RemindersService } from '../reminders/reminders.service';
import { debtStatusFor } from './debt-status';
import { balanceOf, exactMatch, looksLikeSale, suggest } from './match';
import { normalizeOperationCode } from './operation-code';

type Tx = Prisma.TransactionClient;
const OPEN = ['OPEN', 'PARTIAL'] as const;

export interface AllocationInput {
  debtId: string;
  amountCents: number;
}

/**
 * Conciliación: registra los ingresos y los imputa contra las deudas.
 * - Un pago de Mercado Pago se guarda una sola vez (por id del proveedor).
 * - Si su importe coincide con el saldo de UNA deuda abierta, se imputa solo.
 * - Si no, queda en la bandeja "por revisar" con sugerencias; las ventas por
 *   Point o QR sin deuda que coincida se marcan como ignoradas.
 * Toda imputación actualiza en la misma transacción lo pagado de la deuda y
 * lo imputado del pago, con bloqueo de filas para que dos personas (o un
 * aviso duplicado) no imputen dos veces.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: RemindersService,
  ) {}

  /** Registra un pago leído del proveedor. Devuelve true si es un ingreso nuevo de la cuenta. */
  async recordProviderPayment(
    businessId: string,
    accountUserId: string | null,
    p: MerchantPayment,
  ): Promise<boolean> {
    const isIncome =
      p.amountCents > 0 &&
      (!accountUserId || !p.collectorId || p.collectorId === accountUserId);
    const existing = await this.prisma.payment.findUnique({
      where: {
        businessId_source_providerPaymentId: {
          businessId,
          source: 'MERCADOPAGO',
          providerPaymentId: p.id,
        },
      },
    });

    if (existing) {
      // Devuelto o contracargado después de imputado: se deshace la imputación.
      if (p.status !== 'approved' && existing.matchStatus !== 'IGNORED') {
        await this.prisma.$transaction(async (tx) => {
          await this.lockPayment(tx, businessId, existing.id);
          const allocations = await tx.allocation.findMany({
            orderBy: { debtId: 'asc' },
            where: { paymentId: existing.id, reversedAt: null },
          });
          for (const a of allocations) await this.reverseInTx(tx, a.id, null);
          await tx.payment.update({
            where: { id: existing.id },
            data: {
              matchStatus: 'IGNORED',
              notes: `Pago ${p.status} en Mercado Pago`,
            },
          });
        });
      }
      return false;
    }
    if (p.status !== 'approved' || !isIncome) return false;

    const payerCustomerId = await this.customerForPayer(businessId, p.payer);
    let payment: Payment;
    try {
      payment = await this.prisma.payment.create({
        data: {
          businessId,
          source: 'MERCADOPAGO',
          providerPaymentId: p.id,
          amountCents: p.amountCents,
          currency: p.currency,
          receivedAt: p.approvedAt ?? p.createdAt ?? new Date(),
          operationCode:
            normalizeOperationCode(p.operationCode) ?? p.operationCode ?? null,
          operationType: p.operationType ?? null,
          paymentMethodId: p.paymentMethodId ?? null,
          channel: p.channel ?? null,
          payerName: p.payer?.name ?? null,
          payerEmail: p.payer?.email ?? null,
          payerTaxId: p.payer?.taxId?.replace(/\D/g, '') || null,
          customerId: payerCustomerId,
        },
      });
    } catch (e) {
      // El mismo pago llegó por el aviso y por la consulta a la vez.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return false;
      throw e;
    }
    await this.autoMatch(payment);
    return true;
  }

  /** Imputación automática por monto exacto; si no, bandeja o ignorado. */
  async autoMatch(payment: Payment) {
    const debts = await this.prisma.debt.findMany({
      where: { businessId: payment.businessId, status: { in: [...OPEN] } },
      select: {
        id: true,
        customerId: true,
        expectedCents: true,
        paidCents: true,
        dueDate: true,
      },
    });
    const hit = exactMatch(payment.amountCents, debts);
    if (hit && (!payment.customerId || payment.customerId === hit.customerId)) {
      try {
        await this.allocate(
          payment.businessId,
          null,
          payment.id,
          [{ debtId: hit.id, amountCents: payment.amountCents }],
          'EXACT_AMOUNT',
        );
        return;
      } catch (e) {
        // Otra imputación ganó la carrera: queda para revisar.
        this.logger.warn(
          `Imputación automática de ${payment.id} falló: ${(e as Error).message}`,
        );
      }
    }
    if (looksLikeSale(payment.operationType, payment.channel))
      await this.prisma.payment.updateMany({
        where: { id: payment.id, matchStatus: 'UNMATCHED', allocatedCents: 0 },
        data: {
          matchStatus: 'IGNORED',
          notes: 'Venta por Point o QR sin deuda que coincida',
        },
      });
  }

  /** Imputa un pago contra una o varias deudas. */
  async allocate(
    businessId: string,
    userId: string | null,
    paymentId: string,
    items: AllocationInput[],
    method: AllocationMethod = 'MANUAL',
  ) {
    const payment = await this.prisma.$transaction((tx) =>
      this.allocateInTx(tx, businessId, userId, paymentId, items, method),
    );
    await this.notifyPayment(paymentId);
    return payment;
  }

  private async allocateInTx(
    tx: Tx,
    businessId: string,
    userId: string | null,
    paymentId: string,
    items: AllocationInput[],
    method: AllocationMethod,
  ) {
    if (!items.length)
      throw new BadRequestException('Elegí al menos una deuda');
    if (new Set(items.map((i) => i.debtId)).size !== items.length)
      throw new BadRequestException('Hay deudas repetidas');

    const payment = await this.lockPayment(tx, businessId, paymentId);
    if (payment.matchStatus === 'IGNORED')
      throw new ConflictException(
        'Volvé a poner el pago en revisión antes de imputarlo',
      );
    const debtIds = items.map((i) => i.debtId);
    await tx.$queryRaw`SELECT id FROM "Debt" WHERE "businessId" = ${businessId} AND id IN (${Prisma.join(debtIds)}) ORDER BY id FOR UPDATE`;
    const debts = await tx.debt.findMany({
      where: { id: { in: debtIds }, businessId },
    });
    if (debts.length !== items.length)
      throw new NotFoundException('Deuda inexistente');

    if (
      payment.source === 'MANUAL' &&
      payment.customerId &&
      debts.some((d) => d.customerId !== payment.customerId)
    )
      throw new ConflictException(
        'La deuda no corresponde al cliente del pago',
      );
    const total = items.reduce((acc, i) => acc + i.amountCents, 0);
    if (
      items.some(
        (i) => !Number.isSafeInteger(i.amountCents) || i.amountCents <= 0,
      )
    )
      throw new BadRequestException('Importe inválido');
    if (total > payment.amountCents - payment.allocatedCents)
      throw new ConflictException('Se imputa más de lo que queda del pago');

    for (const item of items) {
      const debt = debts.find((d) => d.id === item.debtId)!;
      if (debt.status === 'CANCELED' || debt.status === 'PAID')
        throw new ConflictException(
          `La deuda "${debt.concept}" no está abierta`,
        );
      if (item.amountCents > balanceOf(debt))
        throw new ConflictException(
          `Se imputa más que el saldo de "${debt.concept}"`,
        );
      await tx.allocation.create({
        data: {
          businessId,
          paymentId,
          debtId: debt.id,
          amountCents: item.amountCents,
          method,
          createdById: userId,
        },
      });
      const paidCents = debt.paidCents + item.amountCents;
      const status = debtStatusFor(debt.status, debt.expectedCents, paidCents);
      await tx.debt.update({
        where: { id: debt.id },
        data: {
          paidCents,
          status,
          paidAt: status === 'PAID' ? payment.receivedAt : null,
        },
      });
    }

    const allocatedCents = payment.allocatedCents + total;
    const customers = new Set(debts.map((d) => d.customerId));
    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: {
        allocatedCents,
        matchStatus: matchStatusFor(payment.amountCents, allocatedCents),
        ...(!payment.customerId &&
          customers.size === 1 && { customerId: [...customers][0] }),
      },
    });
    if (userId)
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          action: 'payment.allocate',
          entity: 'payment',
          entityId: paymentId,
          metadata: { items: items.map((i) => ({ ...i })), method },
        },
      });
    return updated;
  }

  private async notifyPayment(paymentId: string) {
    // Recibo y aviso al dueño: si fallan, la imputación ya quedó hecha.
    await this.reminders
      .afterAllocation(paymentId)
      .catch((e: Error) =>
        this.logger.warn(`Avisos del pago ${paymentId} fallaron: ${e.message}`),
      );
  }

  /** Deshace una imputación: la deuda vuelve a tener saldo y el pago, disponible. */
  async reverse(businessId: string, userId: string, allocationId: string) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.allocation.findFirst({
        where: { id: allocationId, businessId },
      });
      if (!a) throw new NotFoundException('Imputación inexistente');
      await this.lockPayment(tx, businessId, a.paymentId);
      const current = await tx.allocation.findUniqueOrThrow({
        where: { id: a.id },
      });
      if (current.reversedAt) return current;
      const reversed = await this.reverseInTx(tx, allocationId, userId);
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          action: 'payment.reverse_allocation',
          entity: 'payment',
          entityId: a.paymentId,
          metadata: {
            allocationId,
            debtId: a.debtId,
            amountCents: a.amountCents,
          },
        },
      });
      return reversed;
    });
  }

  private async reverseInTx(
    tx: Tx,
    allocationId: string,
    userId: string | null,
  ) {
    const a = await tx.allocation.findUniqueOrThrow({
      where: { id: allocationId },
    });
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${a.paymentId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Debt" WHERE id = ${a.debtId} FOR UPDATE`;
    const [payment, debt] = await Promise.all([
      tx.payment.findUniqueOrThrow({ where: { id: a.paymentId } }),
      tx.debt.findUniqueOrThrow({ where: { id: a.debtId } }),
    ]);
    if (
      debt.paidCents < a.amountCents ||
      payment.allocatedCents < a.amountCents
    )
      throw new ConflictException('Los saldos no coinciden con la imputación');
    const paidCents = debt.paidCents - a.amountCents;
    await tx.debt.update({
      where: { id: debt.id },
      data: {
        paidCents,
        status: debtStatusFor(debt.status, debt.expectedCents, paidCents),
        paidAt: null,
      },
    });
    const allocatedCents = payment.allocatedCents - a.amountCents;
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        allocatedCents,
        matchStatus: matchStatusFor(payment.amountCents, allocatedCents),
      },
    });
    await tx.notification.updateMany({
      where: {
        businessId: a.businessId,
        paymentId: a.paymentId,
        status: 'QUEUED',
        template: { in: ['recibo_pago', 'aviso_pago_duenio'] },
      },
      data: {
        status: 'SKIPPED',
        lastError: 'Se revirtió una imputación del pago',
      },
    });
    return tx.allocation.update({
      where: { id: allocationId },
      data: { reversedAt: new Date(), reversedById: userId },
    });
  }

  /** Pago cargado a mano (efectivo u otro medio). Si trae deudas, se imputa en el acto. */
  async createManualPayment(
    businessId: string,
    userId: string,
    input: {
      amountCents: number;
      receivedAt?: Date;
      customerId?: string;
      notes?: string;
      allocations?: AllocationInput[];
      requestId?: string;
    },
  ) {
    // La misma operación mantiene su identificador si se perdió la respuesta HTTP.
    const key = input.requestId;
    const result = await this.prisma.$transaction(async (tx) => {
      if (key) {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key},0))`;
        const existing = await tx.payment.findUnique({
          where: { id: key },
          include: {
            allocations: { select: { debtId: true, amountCents: true } },
          },
        });
        if (existing) {
          const { allocations, ...payment } = existing;
          const signature = (list: AllocationInput[]) =>
            list
              .map((a) => a.debtId + ':' + a.amountCents)
              .sort()
              .join(',');
          if (
            payment.source !== 'MANUAL' ||
            payment.businessId !== businessId ||
            payment.createdById !== userId ||
            payment.amountCents !== input.amountCents ||
            payment.customerId !== (input.customerId ?? null) ||
            payment.notes !== (input.notes ?? null) ||
            (input.receivedAt &&
              payment.receivedAt.getTime() !== input.receivedAt.getTime()) ||
            signature(allocations) !== signature(input.allocations ?? [])
          )
            throw new ConflictException(
              'El identificador de este cobro ya fue utilizado. Revisá el historial antes de continuar.',
            );
          return { payment, notify: false };
        }
      }
      if (
        input.customerId &&
        !(await tx.customer.count({
          where: { id: input.customerId, businessId },
        }))
      )
        throw new NotFoundException('Cliente inexistente');
      const payment = await tx.payment.create({
        data: {
          id: key,
          businessId,
          source: 'MANUAL',
          amountCents: input.amountCents,
          receivedAt: input.receivedAt ?? new Date(),
          customerId: input.customerId,
          notes: input.notes,
          paymentMethodId: 'cash',
          createdById: userId,
        },
      });
      if (!input.allocations?.length) return { payment, notify: false };
      return {
        payment: await this.allocateInTx(
          tx,
          businessId,
          userId,
          payment.id,
          input.allocations,
          'MANUAL',
        ),
        notify: true,
      };
    });
    if (result.notify) await this.notifyPayment(result.payment.id);
    return result.payment;
  }

  /** Marca un ingreso como que no es un cobro de deudas (o lo vuelve a la bandeja). */
  async setIgnored(
    businessId: string,
    userId: string,
    paymentId: string,
    ignored: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, businessId, paymentId);
      if (ignored && payment.allocatedCents > 0)
        throw new ConflictException(
          'El pago tiene imputaciones: deshacelas antes',
        );
      await tx.auditLog.create({
        data: {
          businessId,
          userId,
          action: ignored ? 'payment.ignore' : 'payment.unignore',
          entity: 'payment',
          entityId: paymentId,
        },
      });
      return tx.payment.update({
        where: { id: paymentId },
        data: {
          matchStatus: ignored
            ? 'IGNORED'
            : matchStatusFor(payment.amountCents, payment.allocatedCents),
        },
      });
    });
  }

  /** Sugerencias de deudas para un pago de la bandeja. */
  async suggestionsFor(payment: Payment) {
    const debts = await this.prisma.debt.findMany({
      where: { businessId: payment.businessId, status: { in: [...OPEN] } },
      select: {
        id: true,
        customerId: true,
        expectedCents: true,
        paidCents: true,
        dueDate: true,
      },
    });
    const remaining = payment.amountCents - payment.allocatedCents;
    const payerIds = payment.customerId ? [payment.customerId] : [];
    return suggest(remaining, debts, payerIds);
  }

  /** Cliente que coincide con el pagador (CUIT; si no, nombre exacto). */
  private async customerForPayer(
    businessId: string,
    payer: MerchantPayment['payer'],
  ): Promise<string | null> {
    const taxId = payer?.taxId?.replace(/\D/g, '');
    if (taxId) {
      const c = await this.prisma.customer.findFirst({
        where: { businessId, taxId },
        select: { id: true },
      });
      if (c) return c.id;
    }
    if (payer?.name) {
      const c = await this.prisma.customer.findMany({
        where: {
          businessId,
          firstName: { equals: payer.name, mode: 'insensitive' },
        },
        select: { id: true },
        take: 2,
      });
      if (c.length === 1) return c[0].id;
    }
    return null;
  }

  private async lockPayment(tx: Tx, businessId: string, paymentId: string) {
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE "businessId" = ${businessId} AND id = ${paymentId} FOR UPDATE`;
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, businessId },
    });
    if (!payment) throw new NotFoundException('Pago inexistente');
    return payment;
  }
}

export function matchStatusFor(
  amountCents: number,
  allocatedCents: number,
): PaymentMatchStatus {
  if (allocatedCents <= 0) return 'UNMATCHED';
  return allocatedCents >= amountCents ? 'MATCHED' : 'PARTIAL';
}
