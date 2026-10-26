import { frontendUrl } from '../config/frontend-url';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import {
  BILLING_PROVIDER,
  BillingProvider,
} from './providers/billing-provider';
import { FakeBillingProvider } from './providers/fake.provider';
import { MercadoPagoBillingProvider } from './providers/mercadopago.provider';

/**
 * BILLING_PROVIDER=mercadopago usa la cuenta cobradora de TURNIX
 * (MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET). BILLING_PROVIDER=fake (por defecto fuera
 * de producción) usa el simulador local.
 */
function providerFactory(config: ConfigService): BillingProvider {
  const kind = config.get<string>('BILLING_PROVIDER', 'fake');
  if (kind === 'mercadopago') {
    return new MercadoPagoBillingProvider(
      config.getOrThrow('MP_ACCESS_TOKEN'),
      config.getOrThrow('MP_WEBHOOK_SECRET'),
    );
  }
  if (kind !== 'fake') throw new Error(`BILLING_PROVIDER desconocido: ${kind}`);
  if (config.get('NODE_ENV') === 'production') {
    throw new Error('El simulador de pagos no puede usarse en producción');
  }
  const port = config.get<string>('PORT', '4000');
  return new FakeBillingProvider(
    config.get('FAKE_BILLING_SECRET', 'turnix-fake-billing'),
    `http://127.0.0.1:${port}/api/webhooks/billing/fake`,
    frontendUrl(config),
  );
}

/** Global: SubscriptionsService también habla con el proveedor (pausar, reanudar, cambiar monto). */
@Global()
@Module({
  controllers: [BillingController],
  providers: [
    BillingService,
    {
      provide: BILLING_PROVIDER,
      inject: [ConfigService],
      useFactory: providerFactory,
    },
  ],
  exports: [BILLING_PROVIDER, BillingService],
})
export class BillingModule {}
