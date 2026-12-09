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
import { PrismaService } from '../prisma/prisma.service';
import { ConnectionsService } from './connections.service';
import {
  MERCHANT_PROVIDER,
  MerchantAuthError,
  MerchantPaymentNotFoundError,
  type MerchantProvider,
} from './providers/merchant-provider';

const MAX_WEBHOOK_ATTEMPTS = 5;

export type PaymentWebhookResult = 'processed' | 'duplicate' | 'ignored';

/**
 * Recibe los avisos de pagos de la cuenta de Mercado Pago de cada negocio.
 * Guarda cada aviso una sola vez, reintenta los fallidos y consulta el pago con
 * el token de ESE negocio. La imputación contra deudas (motor de conciliación)
 * se suma en la semana 3 del plan de la Etapa 1.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    @Inject(MERCHANT_PROVIDER) private readonly provider: MerchantProvider,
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
   * Pendiente: guardar el movimiento e imputarlo contra las deudas abiertas.
   */
  async reconcile(
    businessId: string,
    providerPaymentId: string,
  ): Promise<boolean> {
    try {
      await this.provider.getPayment(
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
    return false;
  }
}
