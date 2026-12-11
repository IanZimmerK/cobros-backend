import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CollectionsModule } from '../collections/collections.module';
import { PaymentsModule } from '../payments/payments.module';
import { ClaudeReceiptReader } from './readers/claude-receipt-reader';
import { FakeReceiptReader } from './readers/fake-receipt-reader';
import { RECEIPT_READER } from './readers/receipt-reader';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';
import {
  CloudApiWhatsAppMedia,
  FakeWhatsAppMedia,
  WHATSAPP_MEDIA,
} from './whatsapp-inbound';
import { WhatsAppInboundController } from './whatsapp-inbound.controller';

/**
 * RECEIPTS_AI_PROVIDER=anthropic (ANTHROPIC_API_KEY, RECEIPTS_AI_MODEL) o fake.
 * WHATSAPP_PROVIDER=cloud baja los archivos de WhatsApp con WHATSAPP_TOKEN.
 */
@Module({
  imports: [CollectionsModule, PaymentsModule],
  controllers: [ReceiptsController, WhatsAppInboundController],
  providers: [
    ReceiptsService,
    {
      provide: RECEIPT_READER,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        c.get('RECEIPTS_AI_PROVIDER', 'fake') === 'anthropic'
          ? new ClaudeReceiptReader(
              c.getOrThrow('ANTHROPIC_API_KEY'),
              c.get('RECEIPTS_AI_MODEL', 'claude-haiku-5-5'),
            )
          : new FakeReceiptReader(),
    },
    {
      provide: WHATSAPP_MEDIA,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        c.get('WHATSAPP_PROVIDER', 'log') === 'cloud'
          ? new CloudApiWhatsAppMedia(c.getOrThrow('WHATSAPP_TOKEN'))
          : new FakeWhatsAppMedia(),
    },
  ],
})
export class ReceiptsModule {}
