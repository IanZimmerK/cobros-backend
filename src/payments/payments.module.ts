import { CollectionsModule } from '../collections/collections.module';
import { frontendUrl } from '../config/frontend-url';
import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { TokenCipher } from '../common/token-cipher';
import { ConnectionsService, TOKEN_CIPHER } from './connections.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { FakeMerchantProvider } from './providers/fake-merchant.provider';
import { MercadoPagoMerchantProvider } from './providers/mercadopago-merchant.provider';
import {
  MERCHANT_PROVIDER,
  MerchantProvider,
} from './providers/merchant-provider';

/**
 * PAYMENTS_PROVIDER=mercadopago: aplicación de Mercado Pago de la plataforma
 * (MP_APP_CLIENT_ID, MP_APP_CLIENT_SECRET, MP_APP_WEBHOOK_SECRET).
 * PAYMENTS_PROVIDER=fake (por defecto fuera de producción): simulador local.
 */
function merchantProvider(config: ConfigService): MerchantProvider {
  const kind = config.get<string>('PAYMENTS_PROVIDER', 'fake');
  if (kind === 'mercadopago') {
    return new MercadoPagoMerchantProvider(
      config.getOrThrow('MP_APP_CLIENT_ID'),
      config.getOrThrow('MP_APP_CLIENT_SECRET'),
      config.getOrThrow('MP_APP_WEBHOOK_SECRET'),
    );
  }
  if (kind !== 'fake')
    throw new Error(`PAYMENTS_PROVIDER desconocido: ${kind}`);
  if (config.get('NODE_ENV') === 'production') {
    throw new Error('El simulador de pagos no puede usarse en producción');
  }
  return new FakeMerchantProvider(
    config.get('FAKE_PAYMENTS_SECRET', 'turnix-fake-payments'),
    frontendUrl(config),
  );
}

/** Clave de cifrado de tokens. En desarrollo, si falta, se deriva de JWT_SECRET. */
function tokenCipher(config: ConfigService) {
  const key = config.get<string>('TOKEN_ENCRYPTION_KEY');
  if (key) return new TokenCipher(key);
  if (config.get('NODE_ENV') === 'production') {
    throw new Error('Falta TOKEN_ENCRYPTION_KEY');
  }
  new Logger('PaymentsModule').warn(
    'TOKEN_ENCRYPTION_KEY no configurada: se usa una clave derivada (solo desarrollo)',
  );
  const derived = createHash('sha256')
    .update(`turnix-dev:${config.getOrThrow<string>('JWT_SECRET')}`)
    .digest();
  return new TokenCipher(derived.toString('base64'));
}

@Module({
  imports: [CollectionsModule],
  controllers: [PaymentsController],
  providers: [
    ConnectionsService,
    PaymentsService,
    {
      provide: MERCHANT_PROVIDER,
      inject: [ConfigService],
      useFactory: merchantProvider,
    },
    { provide: TOKEN_CIPHER, inject: [ConfigService], useFactory: tokenCipher },
  ],
  exports: [ConnectionsService, PaymentsService],
})
export class PaymentsModule {}
