import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import type { Request } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { AllowWhenReadOnly } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { BillingService } from './billing.service';
import { CreateCheckoutDto, SimulateDto } from './dto/checkout.dto';
import {
  BILLING_PROVIDER,
  type BillingProvider,
  InvalidWebhookSignatureError,
} from './providers/billing-provider';
import { FakeBillingProvider } from './providers/fake.provider';

@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    @Inject(BILLING_PROVIDER) private readonly provider: BillingProvider,
  ) {}

  /** Suscribirse, cambiar medio de pago, subir de plan o regularizar una deuda. */
  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @AllowWhenReadOnly()
  @Post('businesses/:businessId/subscription/checkout')
  checkout(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateCheckoutDto,
  ) {
    return this.billing.createCheckout(t.businessId, user, dto);
  }

  /**
   * Notificaciones del proveedor. Responde 200 una vez procesada (o si es un
   * duplicado); ante un error responde 500 para que el proveedor reintente.
   */
  @HttpCode(200)
  @Post('webhooks/billing/:provider')
  async webhook(@Param('provider') provider: string, @Req() req: Request) {
    try {
      const result = await this.billing.ingestWebhook(provider, {
        headers: req.headers,
        query: req.query,
        body: req.body as unknown,
      });
      return { result };
    } catch (e) {
      if (e instanceof InvalidWebhookSignatureError)
        throw new UnauthorizedException(e.message);
      throw e;
    }
  }

  // ——— Simulador de pagos: solo con BILLING_PROVIDER=fake (desarrollo) ———

  @Get('dev/billing/checkouts/:id')
  describe(@Param('id') id: string) {
    return this.fake().describe(id);
  }

  @HttpCode(200)
  @Post('dev/billing/checkouts/:id/authorize')
  async authorize(@Param('id') id: string, @Body() dto: SimulateDto) {
    await this.fake().authorize(id, dto.result);
    return { ok: true };
  }

  @HttpCode(200)
  @Post('dev/billing/subscriptions/:id/charge')
  charge(@Param('id') id: string, @Body() dto: SimulateDto) {
    return this.fake().charge(id, dto.result);
  }

  @HttpCode(200)
  @Post('dev/billing/payments/:id/refund')
  async refund(@Param('id') id: string) {
    await this.fake().refund(id);
    return { ok: true };
  }

  private fake() {
    if (!(this.provider instanceof FakeBillingProvider))
      throw new NotFoundException();
    return this.provider;
  }
}
