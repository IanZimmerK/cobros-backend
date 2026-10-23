import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MemberRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { InvalidWebhookSignatureError } from '../billing/providers/billing-provider';
import { RequiresFeature } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { ConnectionsService } from './connections.service';
import { SimulateOAuthDto, SimulatePaymentDto } from './dto/payments.dto';
import { PaymentsService } from './payments.service';
import { FakeMerchantProvider } from './providers/fake-merchant.provider';
import {
  MERCHANT_PROVIDER,
  type MerchantProvider,
} from './providers/merchant-provider';

@Controller()
export class PaymentsController {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly payments: PaymentsService,
    private readonly config: ConfigService,
    @Inject(MERCHANT_PROVIDER) private readonly provider: MerchantProvider,
  ) {}

  // ——— Configuración → Integraciones → Mercado Pago ———

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Get('businesses/:businessId/integrations/mercadopago')
  status(@Tenant() t: TenantContext) {
    return this.connections.status(t.businessId);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @RequiresFeature('online_payments')
  @Post('businesses/:businessId/integrations/mercadopago/connect')
  connect(@Tenant() t: TenantContext, @CurrentUser() user: JwtPayload) {
    return this.connections.start(t.businessId, user.sub);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER)
  @Delete('businesses/:businessId/integrations/mercadopago')
  disconnect(@Tenant() t: TenantContext) {
    return this.connections.disconnect(t.businessId);
  }

  /** Vuelta del OAuth: el proveedor redirige acá con code y state. */
  @Get('integrations/mercadopago/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: Response,
  ) {
    const frontend = this.config.get<string>(
      'FRONTEND_URL',
      'http://localhost:3000',
    );
    if (!code || !state) return res.redirect(`${frontend}/panel?mp=error`);
    try {
      const businessId = await this.connections.complete(code, state);
      return res.redirect(
        `${frontend}/panel/${businessId}/configuracion?mp=connected`,
      );
    } catch {
      return res.redirect(`${frontend}/panel?mp=error`);
    }
  }

  // ——— Cobros ———

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @HttpCode(200)
  @Post('businesses/:businessId/payments/:paymentId/refund')
  refund(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.refund(t.businessId, paymentId, user.sub);
  }

  /** Notificaciones de pagos de las cuentas de los negocios. */
  @HttpCode(200)
  @Post('webhooks/payments/:provider')
  async webhook(
    @Param('provider') provider: string,
    @Query('business') businessId: string | undefined,
    @Req() req: Request,
  ) {
    try {
      const result = await this.payments.ingestWebhook(provider, businessId, {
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

  // ——— Simulador: solo con PAYMENTS_PROVIDER=fake (desarrollo) ———

  /** Pantalla de autorización simulada: devuelve a dónde redirigir con el code. */
  @HttpCode(200)
  @Post('dev/payments/oauth/authorize')
  authorizeOAuth(@Body() dto: SimulateOAuthDto) {
    const expected = `${this.config.get('API_PUBLIC_URL', 'http://localhost:4000/api')}/integrations/mercadopago/callback`;
    // Como el proveedor real: solo redirige a la URL registrada de la aplicación.
    if (dto.redirectUri !== expected)
      throw new ForbiddenException('redirect_uri no registrada');
    const code = this.fake().issueCode(dto.account);
    const url = new URL(dto.redirectUri);
    url.searchParams.set('code', code);
    url.searchParams.set('state', dto.state);
    return { redirectUrl: url.toString() };
  }

  @Get('dev/payments/preferences/:id')
  preference(@Param('id') id: string) {
    return this.fake().describePreference(id);
  }

  @HttpCode(200)
  @Post('dev/payments/preferences/:id/pay')
  pay(@Param('id') id: string, @Body() dto: SimulatePaymentDto) {
    return this.fake().pay(id, dto.result);
  }

  private fake() {
    if (!(this.provider instanceof FakeMerchantProvider))
      throw new NotFoundException();
    return this.provider;
  }
}
