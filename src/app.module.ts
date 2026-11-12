import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OrdersModule } from './orders/orders.module';
import { CheckoutModule } from './checkout/checkout.module';
import { MediaModule } from './media/media.module';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { AvailabilityModule } from './availability/availability.module';
import { BillingModule } from './billing/billing.module';
import { BookingsModule } from './bookings/bookings.module';
import { CashModule } from './cash/cash.module';
import { CatalogModule } from './catalog/catalog.module';
import { validateEnv } from './config/env.validation';
import { CustomersModule } from './customers/customers.module';
import { HealthController } from './health.controller';
import { ReturnController } from './return.controller';
import { InventoryModule } from './inventory/inventory.module';
import { InvitationsModule } from './invitations/invitations.module';
import { MetricsModule } from './metrics/metrics.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { PublicModule } from './public/public.module';
import { ReportsModule } from './reports/reports.module';
import { TournamentsModule } from './tournaments/tournaments.module';
import { SettingsModule } from './settings/settings.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    MediaModule,
    CheckoutModule,
    OrdersModule,
    SubscriptionsModule,
    BillingModule,
    NotificationsModule,
    AuthModule,
    CatalogModule,
    InvitationsModule,
    AvailabilityModule,
    CustomersModule,
    BookingsModule,
    PublicModule,
    PaymentsModule,
    CashModule,
    MetricsModule,
    InventoryModule,
    ReportsModule,
    AdminModule,
    SettingsModule,
    TournamentsModule,
  ],
  controllers: [HealthController, ReturnController],
})
export class AppModule {}
