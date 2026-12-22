import { BusinessWhatsApp, WhatsAppController } from './whatsapp-business';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import {
  EMAIL_SENDER,
  LogEmailSender,
  LogWhatsAppSender,
  SmtpEmailSender,
  WHATSAPP_SENDER,
} from './senders/senders';

/**
 * EMAIL_PROVIDER=smtp (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM) o log.
 * WHATSAPP_PROVIDER=cloud (cuenta por negocio) o log.
 * Global: bookings y pagos avisan al confirmar, reprogramar o cancelar.
 */
@Global()
@Module({
  controllers: [NotificationsController, WhatsAppController],
  providers: [
    BusinessWhatsApp,
    NotificationsService,
    {
      provide: EMAIL_SENDER,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        c.get('EMAIL_PROVIDER', 'log') === 'smtp'
          ? new SmtpEmailSender(
              {
                host: c.getOrThrow('SMTP_HOST'),
                port: Number(c.get('SMTP_PORT', 587)),
                user: c.get('SMTP_USER'),
                pass: c.get('SMTP_PASS'),
              },
              c.getOrThrow('EMAIL_FROM'),
            )
          : new LogEmailSender(),
    },
    {
      provide: WHATSAPP_SENDER,
      inject: [ConfigService, BusinessWhatsApp],
      useFactory: (c: ConfigService, wa: BusinessWhatsApp) =>
        c.get('WHATSAPP_PROVIDER') === 'cloud' ? wa : new LogWhatsAppSender(),
    },
  ],
  exports: [BusinessWhatsApp, NotificationsService, EMAIL_SENDER],
})
export class NotificationsModule {}
