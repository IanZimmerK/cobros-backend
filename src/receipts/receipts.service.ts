import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, Receipt, ReceiptSource, ReceiptStatus } from '@prisma/client';
import { exactMatch } from '../collections/match';
import { normalizeOperationCode } from '../collections/operation-code';
import { ReconciliationService } from '../collections/reconciliation.service';
import { NotificationsService } from '../notifications/notifications.service';
import { toWhatsAppNumber } from '../notifications/templates';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { receiptAlertMessage } from '../reminders/templates';
import { RECEIPT_READER, type ReceiptReader } from './readers/receipt-reader';
import { verify, type Verdict } from './verify';

const MAX_BYTES = 2 * 1024 * 1024;
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/** Hasta cuándo se espera que aparezca el pago de un comprobante antes de marcarlo falso. */
const WAIT_FOR_PAYMENT_MS = 2 * 60 * 60 * 1000;
/** Pagos contra los que se busca un comprobante: los de los últimos 45 días. */
const LOOKBACK_MS = 45 * 24 * 60 * 60 * 1000;

export interface NewReceipt {
  source: ReceiptSource;
  data: Buffer;
  mimeType: string;
  customerId?: string | null;
  fromPhone?: string | null;
}

/**
 * Comprobantes de transferencia (RF-14 a RF-17): se leen con IA y se
 * contrastan con los pagos reales de la cuenta. Si coincide y se sabe de qué
 * cliente es, el pago se imputa a sus deudas. Si el código no existe en la
 * cuenta, el importe no coincide o el pago ya tenía otro comprobante, se avisa
 * al dueño.
 */
@Injectable()
export class ReceiptsService {
  private readonly logger = new Logger(ReceiptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: ReconciliationService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    @Inject(RECEIPT_READER) private readonly reader: ReceiptReader,
  ) {}

  /** Guarda el comprobante (imagen privada), lo lee y lo verifica. */
  async create(businessId: string, input: NewReceipt) {
    if (!MIME_TYPES.includes(input.mimeType))
      throw new BadRequestException(
        'El comprobante tiene que ser una imagen (JPG, PNG, WebP) o un PDF',
      );
    if (!input.data.length || input.data.length > MAX_BYTES)
      throw new BadRequestException(
        'El comprobante no puede pesar más de 2 MB',
      );
    if (input.customerId) {
      const ok = await this.prisma.customer.count({
        where: { id: input.customerId, businessId },
      });
      if (!ok) throw new NotFoundException('Cliente inexistente');
    }
    const customerId =
      input.customerId ??
      (input.fromPhone
        ? await this.customerByPhone(businessId, input.fromPhone)
        : null);
    const asset = await this.prisma.mediaAsset.create({
      data: {
        businessId,
        mimeType: input.mimeType,
        size: input.data.length,
        data: new Uint8Array(input.data),
        private: true,
      },
      select: { id: true },
    });
    const receipt = await this.prisma.receipt.create({
      data: {
        businessId,
        source: input.source,
        mediaAssetId: asset.id,
        mimeType: input.mimeType,
        fromPhone: input.fromPhone ?? null,
        customerId,
      },
    });
    return this.read(receipt, input.data);
  }

  /** Lectura con IA y verificación. */
  private async read(receipt: Receipt, data: Buffer) {
    let e;
    try {
      e = await this.reader.read(data, receipt.mimeType ?? 'image/jpeg');
    } catch (err) {
      this.logger.warn(
        `Lectura del comprobante ${receipt.id} falló: ${(err as Error).message}`,
      );
      return this.prisma.receipt.update({
        where: { id: receipt.id },
        data: {
          status: 'NEEDS_REVIEW',
          reviewNote: 'No se pudo leer automáticamente',
        },
      });
    }
    const customerId =
      receipt.customerId ??
      (e.payerTaxId
        ? await this.customerByTaxId(receipt.businessId, e.payerTaxId)
        : null);
    const updated = await this.prisma.receipt.update({
      where: { id: receipt.id },
      data: {
        status: e.isReceipt ? 'READ' : 'NEEDS_REVIEW',
        reviewNote: e.isReceipt ? null : 'No parece un comprobante de pago',
        amountCents: e.amountCents,
        paidAt: e.paidAt,
        payerName: e.payerName,
        payerTaxId: e.payerTaxId,
        bankName: e.bankName,
        operationCode: e.operationCode,
        normalizedCode: normalizeOperationCode(e.operationCode),
        confidence: e.confidence,
        extraction: e.raw ?? Prisma.JsonNull,
        customerId,
      },
    });
    return e.isReceipt ? this.check(updated, true) : updated;
  }

  /** Contrasta un comprobante leído con los pagos de la cuenta. */
  async check(receipt: Receipt, allowSync: boolean): Promise<Receipt> {
    let verdict = await this.verdictFor(receipt);
    if (verdict.kind === 'not_found' && allowSync) {
      // Puede que el aviso del pago todavía no haya llegado: se consulta ya.
      await this.payments.syncRecent(receipt.businessId).catch(() => 0);
      verdict = await this.verdictFor(receipt);
    }
    return this.apply(receipt, verdict);
  }

  private async verdictFor(receipt: Receipt): Promise<Verdict> {
    const since = new Date(Date.now() - LOOKBACK_MS);
    const [payments, used] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          businessId: receipt.businessId,
          source: 'MERCADOPAGO',
          receivedAt: { gte: since },
        },
        select: {
          id: true,
          providerPaymentId: true,
          operationCode: true,
          amountCents: true,
          receivedAt: true,
        },
      }),
      this.prisma.receipt.findMany({
        where: {
          businessId: receipt.businessId,
          status: 'MATCHED',
          paymentId: { not: null },
          id: { not: receipt.id },
        },
        select: { id: true, paymentId: true },
      }),
    ]);
    return verify(
      {
        operationCode: receipt.operationCode,
        amountCents: receipt.amountCents,
        paidAt: receipt.paidAt,
      },
      payments,
      new Map(used.map((r) => [r.paymentId!, r.id])),
    );
  }

  private async apply(receipt: Receipt, v: Verdict): Promise<Receipt> {
    const set = (
      status: ReceiptStatus,
      data: Prisma.ReceiptUncheckedUpdateInput = {},
    ) =>
      this.prisma.receipt.update({
        where: { id: receipt.id },
        data: { status, ...data },
      });

    switch (v.kind) {
      case 'matched': {
        const updated = await set('MATCHED', {
          paymentId: v.paymentId,
          reviewNote: null,
        });
        await this.allocateForCustomer(updated, v.method);
        return updated;
      }
      case 'reused': {
        const updated = await set('REUSED', {
          paymentId: v.paymentId,
          reviewNote: 'Ese pago ya estaba respaldado por otro comprobante',
        });
        await this.alertOwner(updated, 'reused');
        return updated;
      }
      case 'amount_mismatch': {
        const updated = await set('FAKE', {
          paymentId: v.paymentId,
          reviewNote:
            'El código existe, pero el importe no coincide con el pago real',
        });
        await this.alertOwner(updated, 'amount');
        return updated;
      }
      case 'not_found': {
        const reference = receipt.paidAt ?? receipt.createdAt;
        if (Date.now() - reference.getTime() < WAIT_FOR_PAYMENT_MS)
          return set('READ', {
            reviewNote:
              'Todavía no aparece el pago en la cuenta: se vuelve a buscar',
          });
        const updated = await set('FAKE', {
          reviewNote: 'No hay ningún pago con esos datos en la cuenta',
        });
        await this.alertOwner(updated, 'fake');
        return updated;
      }
      case 'ambiguous':
        return set('NEEDS_REVIEW', {
          reviewNote:
            'Hay varios pagos de ese importe a esa hora: elegí cuál es',
        });
      case 'unreadable':
        return set('NEEDS_REVIEW', {
          reviewNote: 'No se pudo leer el importe ni el código',
        });
    }
  }

  /** Si se sabe de qué cliente es, imputa el pago a sus deudas (la de saldo exacto o las más viejas). */
  private async allocateForCustomer(
    receipt: Receipt,
    method: 'RECEIPT_CODE' | 'AMOUNT_AND_TIME',
  ) {
    if (!receipt.paymentId) return;
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: receipt.paymentId },
    });
    const customerId = receipt.customerId ?? payment.customerId;
    const remaining = payment.amountCents - payment.allocatedCents;
    if (!customerId || remaining <= 0 || payment.matchStatus === 'IGNORED')
      return;
    const debts = await this.prisma.debt.findMany({
      where: {
        businessId: receipt.businessId,
        customerId,
        status: { in: ['OPEN', 'PARTIAL'] },
      },
      orderBy: { dueDate: 'asc' },
      select: {
        id: true,
        customerId: true,
        expectedCents: true,
        paidCents: true,
        dueDate: true,
      },
    });
    const exact = exactMatch(remaining, debts);
    const items: { debtId: string; amountCents: number }[] = [];
    if (exact) items.push({ debtId: exact.id, amountCents: remaining });
    else {
      let left = remaining;
      for (const d of debts) {
        if (left <= 0) break;
        const take = Math.min(left, d.expectedCents - d.paidCents);
        if (take > 0) items.push({ debtId: d.id, amountCents: take });
        left -= take;
      }
    }
    if (!items.length) return;
    await this.reconciliation
      .allocate(receipt.businessId, null, payment.id, items, method)
      .catch((e: Error) =>
        this.logger.warn(
          `No se pudo imputar el pago del comprobante ${receipt.id}: ${e.message}`,
        ),
      );
  }

  private async alertOwner(
    receipt: Receipt,
    problem: 'fake' | 'reused' | 'amount',
  ) {
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: receipt.businessId },
    });
    if (!business.ownerWhatsapp) return;
    const customer = receipt.customerId
      ? await this.prisma.customer.findUnique({
          where: { id: receipt.customerId },
          select: { firstName: true },
        })
      : null;
    const msg = receiptAlertMessage({
      customerName:
        customer?.firstName ??
        receipt.payerName ??
        receipt.fromPhone ??
        'un cliente',
      amountCents: receipt.amountCents,
      problem,
    });
    await this.notifications.enqueue({
      businessId: business.id,
      channel: 'WHATSAPP',
      template: msg.template,
      params: msg.params,
      body: msg.body,
      recipient: toWhatsAppNumber(business.ownerWhatsapp),
      dedupeKey: `receipt-alert:${receipt.id}`,
      customerId: receipt.customerId,
    });
  }

  /** Reintenta los comprobantes cuyo pago todavía no apareció. */
  @Cron('0 */10 * * * *')
  async retryPending() {
    const pending = await this.prisma.receipt.findMany({
      where: {
        status: 'READ',
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      take: 100,
    });
    for (const r of pending) await this.check(r, false).catch(() => undefined);
  }

  /** Decisión de una persona sobre un comprobante dudoso. */
  async review(
    businessId: string,
    userId: string,
    id: string,
    action: 'approve' | 'reject',
    paymentId?: string,
    note?: string,
  ) {
    const receipt = await this.prisma.receipt.findFirst({
      where: { id, businessId },
    });
    if (!receipt) throw new NotFoundException('Comprobante inexistente');
    if (action === 'reject')
      return this.prisma.receipt.update({
        where: { id },
        data: {
          status: 'REJECTED',
          reviewNote: note ?? null,
          reviewedById: userId,
          reviewedAt: new Date(),
        },
      });
    const target = paymentId ?? receipt.paymentId;
    if (!target)
      throw new BadRequestException(
        'Elegí el pago al que corresponde el comprobante',
      );
    const payment = await this.prisma.payment.findFirst({
      where: { id: target, businessId },
    });
    if (!payment) throw new NotFoundException('Pago inexistente');
    const updated = await this.prisma.receipt.update({
      where: { id },
      data: {
        status: 'MATCHED',
        paymentId: payment.id,
        reviewNote: note ?? null,
        reviewedById: userId,
        reviewedAt: new Date(),
      },
    });
    await this.allocateForCustomer(updated, 'RECEIPT_CODE');
    return updated;
  }

  async image(businessId: string, id: string) {
    const receipt = await this.prisma.receipt.findFirst({
      where: { id, businessId },
      select: { mediaAssetId: true },
    });
    if (!receipt?.mediaAssetId)
      throw new NotFoundException('Comprobante inexistente');
    return this.prisma.mediaAsset.findUniqueOrThrow({
      where: { id: receipt.mediaAssetId },
    });
  }

  private async customerByPhone(businessId: string, phone: string) {
    const wa = toWhatsAppNumber(phone) ?? phone.replace(/\D/g, '');
    const local = wa.replace(/^549/, '');
    const found = await this.prisma.customer.findMany({
      where: { businessId, phone: { contains: local.slice(-8) } },
      select: { id: true, phone: true },
      take: 5,
    });
    const hit = found.filter(
      (c) => c.phone && toWhatsAppNumber(c.phone) === wa,
    );
    return hit.length === 1 ? hit[0].id : null;
  }

  private async customerByTaxId(businessId: string, taxId: string) {
    const found = await this.prisma.customer.findMany({
      where: { businessId, taxId },
      select: { id: true },
      take: 2,
    });
    return found.length === 1 ? found[0].id : null;
  }
}
