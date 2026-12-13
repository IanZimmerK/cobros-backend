import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MediaModule } from './media/media.module';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { validateEnv } from './config/env.validation';
import { CollectionsModule } from './collections/collections.module';
import { CustomersModule } from './customers/customers.module';
import { InsightsModule } from './insights/insights.module';
import { ReceiptsModule } from './receipts/receipts.module';
import { RemindersModule } from './reminders/reminders.module';
import { DebtsModule } from './debts/debts.module';
import { HealthController } from './health.controller';
import { InvitationsModule } from './invitations/invitations.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { SettingsModule } from './settings/settings.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    MediaModule,
    SubscriptionsModule,
    BillingModule,
    NotificationsModule,
    AuthModule,
    InvitationsModule,
    CustomersModule,
    CollectionsModule,
    RemindersModule,
    ReceiptsModule,
    InsightsModule,
    DebtsModule,
    PaymentsModule,
    AdminModule,
    SettingsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
