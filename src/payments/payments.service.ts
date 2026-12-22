import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, WebhookEvent } from '@prisma/client';
import type { WebhookRequest } from '../billing/providers/billing-provider';
import { ReconciliationService } from '../collections/reconciliation.service';
import { PrismaService } from '../prisma/prisma.service';
import { ConnectionsService } from './connections.service';
import {
  MERCHANT_PROVIDER,
  MerchantAuthError,
  MerchantPaymentNotFoundError,
  type MerchantProvider,
} from './providers/merchant-provider';

const MAX_WEBHOOK_ATTEMPTS = 5;
/** Ventana de la consulta de respaldo: pagos de las últimas 48 h. */
const SYNC_WINDOW_MS = 48 * 60 * 60 * 1000;

export type PaymentWebhookResult = 'processed' | 'duplicate' | 'ignored';

/**
 * Lee los pagos que entran a la cuenta de Mercado Pago de cada negocio:
 * - por aviso (webhook): se guarda una sola vez, se reintenta si falla y el pago
 *   se consulta con el token de ESE negocio;
 * - por consulta de respaldo cada 15 minutos, por si se pierde un aviso.
 * Cada ingreso pasa a la conciliación (imputación contra deudas).
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    @Inject(MERCHANT_PROVIDER) private readonly provider: MerchantProvider,
    private readonly reconciliation: ReconciliationService,
  ) {}

  private get webhookProvider() {
    return `${this.provider.name}-merchant`;
  }

  async ingestWebhook(
    providerName: string,
    businessId: string | undefined,
    req: WebhookRequest,
  ): Promise<PaymentWebhookResult> {
    if (providerName !== this.provider.name) throw new NotFoundException();
    const parsed = this.provider.parseWebhook(req); // lanza si la firma es inválida
    if (!parsed) return 'ignored';
    // Los avisos de la aplicación traen el user_id de la cuenta; los de una
    // preferencia, el negocio en la URL.
    if (!businessId && parsed.accountUserId) {
      const conn = await this.prisma.merchantPaymentConnection.findFirst({
        where: {
          provider: this.provider.name,
          providerUserId: parsed.accountUserId,
        },
        select: { businessId: true },
      });
      businessId = conn?.businessId;
      if (!businessId) return 'ignored';
    }
    if (!businessId) throw new BadRequestException('Falta el negocio');

    let event: WebhookEvent;
    try {
      event = await this.prisma.webhookEvent.create({
        data: {
          provider: this.webhookProvider,
          eventKey: `${businessId}:${parsed.eventKey}`,
          topic: 'payment',
          resourceId: `${businessId}:${parsed.paymentId}`,
          payload: req.body ?? {},
        },
      });
    } catch (e) {
      if (
        !(e instanceof Prisma.PrismaClientKnownRequestError) ||
        e.code !== 'P2002'
      )
        throw e;
      const existing = await this.prisma.webhookEvent.findUniqueOrThrow({
        where: {
          provider_eventKey: {
            provider: this.webhookProvider,
            eventKey: `${businessId}:${parsed.eventKey}`,
          },
        },
      });
      if (existing.status === 'PROCESSED' || existing.status === 'IGNORED')
        return 'duplicate';
      event = existing;
    }
    return this.process(event);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async retryFailedWebhooks() {
    const failed = await this.prisma.webhookEvent.findMany({
      where: {
        provider: this.webhookProvider,
        status: 'FAILED',
        attempts: { lt: MAX_WEBHOOK_ATTEMPTS },
      },
      orderBy: { receivedAt: 'asc' },
      take: 50,
    });
    for (const event of failed)
      await this.process(event).catch(() => undefined);
  }

  private async process(event: WebhookEvent): Promise<PaymentWebhookResult> {
    const [businessId, paymentId] = event.resourceId.split(':');
    try {
      const handled = await this.reconcile(businessId, paymentId);
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: handled ? 'PROCESSED' : 'IGNORED',
          attempts: { increment: 1 },
          processedAt: new Date(),
          lastError: null,
        },
      });
      return handled ? 'processed' : 'ignored';
    } catch (e) {
      this.logger.error(
        `Webhook de pago ${event.id} falló: ${(e as Error).message}`,
      );
      await this.prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: 'FAILED',
          attempts: { increment: 1 },
          lastError: (e as Error).message.slice(0, 500),
        },
      });
      throw e;
    }
  }

  /**
   * Consulta el pago en el proveedor con el token de ESE negocio: así solo se
   * acepta un pago que efectivamente entró en la cuenta de ese comercio.
   */
  async reconcile(
    businessId: string,
    providerPaymentId: string,
  ): Promise<boolean> {
    // Tras una baja siguen entrando ajustes y devoluciones de pagos ya registrados.
    if (!(await this.connections.canImport(businessId))) {
      const known = await this.prisma.payment.findUnique({
        where: {
          businessId_source_providerPaymentId: {
            businessId,
            source: 'MERCADOPAGO',
            providerPaymentId,
          },
        },
        select: { id: true },
      });
      if (!known) return false;
    }
    const accountUserId = await this.accountUserId(businessId);
    let payment;
    try {
      payment = await this.provider.getPayment(
        await this.connections.accessToken(businessId),
        providerPaymentId,
      );
    } catch (e) {
      // El pago no es de este negocio (p. ej. ?business= alterado): no es nuestro.
      if (e instanceof MerchantPaymentNotFoundError) return false;
      if (e instanceof MerchantAuthError)
        await this.connections.markAuthError(businessId, e.message);
      throw e;
    }
    await this.connections.touch(businessId);
    return this.reconciliation.recordProviderPayment(
      businessId,
      accountUserId,
      payment,
    );
  }

  /** Trae los pagos recientes de la cuenta (respaldo de los avisos). Devuelve cuántos ingresos nuevos registró. */
  async syncRecent(businessId: string): Promise<number> {
    if (!(await this.connections.canImport(businessId))) return 0;
    const accountUserId = await this.accountUserId(businessId);
    let payments;
    try {
      payments = await this.provider.listPayments(
        await this.connections.accessToken(businessId),
        new Date(Date.now() - SYNC_WINDOW_MS),
      );
    } catch (e) {
      if (e instanceof MerchantAuthError)
        await this.connections.markAuthError(businessId, e.message);
      throw e;
    }
    let created = 0;
    // Del más viejo al más nuevo: si dos pagos compiten por una deuda, gana el primero.
    for (const p of payments.reverse())
      if (
        await this.reconciliation.recordProviderPayment(
          businessId,
          accountUserId,
          p,
        )
      )
        created++;
    return created;
  }

  @Cron('0 */15 * * * *')
  async syncAll() {
    const conns = await this.prisma.merchantPaymentConnection.findMany({
      where: { status: 'CONNECTED', provider: this.provider.name },
      select: { businessId: true },
    });
    for (const c of conns)
      await this.syncRecent(c.businessId).catch((e: Error) =>
        this.logger.warn(
          `Consulta de pagos de ${c.businessId} falló: ${e.message}`,
        ),
      );
  }

  private async accountUserId(businessId: string) {
    const conn = await this.prisma.merchantPaymentConnection.findUnique({
      where: { businessId },
      select: { providerUserId: true },
    });
    return conn?.providerUserId ?? null;
  }
}
