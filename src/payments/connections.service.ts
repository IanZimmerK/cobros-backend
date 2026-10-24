import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MerchantPaymentConnection } from '@prisma/client';
import { randomBytes } from 'crypto';
import { TokenCipher } from '../common/token-cipher';
import { PrismaService } from '../prisma/prisma.service';
import {
  MERCHANT_PROVIDER,
  MerchantAuthError,
  type MerchantProvider,
  OAuthTokens,
} from './providers/merchant-provider';

const STATE_TTL_MS = 10 * 60 * 1000;
/** Se renueva el token si vence antes de esto. */
const REFRESH_MARGIN_MS = 7 * 24 * 60 * 60 * 1000;

export const TOKEN_CIPHER = Symbol('TOKEN_CIPHER');

/** Vinculación OAuth de la cuenta de Mercado Pago de cada negocio. */
@Injectable()
export class ConnectionsService {
  private readonly logger = new Logger(ConnectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(MERCHANT_PROVIDER) private readonly provider: MerchantProvider,
    @Inject(TOKEN_CIPHER) private readonly cipher: TokenCipher,
  ) {}

  private get redirectUri() {
    return `${this.config.get('API_PUBLIC_URL', 'http://localhost:4000/api')}/integrations/mercadopago/callback`;
  }

  /** Paso 1: URL de autorización con un `state` de un solo uso atado al negocio y al usuario. */
  async start(businessId: string, userId: string) {
    const state = randomBytes(24).toString('base64url');
    await this.prisma.oAuthState.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    await this.prisma.oAuthState.create({
      data: {
        state,
        businessId,
        userId,
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });
    return {
      authorizationUrl: this.provider.authorizationUrl(state, this.redirectUri),
    };
  }

  /** Paso 2: el proveedor vuelve con code y state. Devuelve el negocio para redirigir al panel. */
  async complete(code: string, state: string): Promise<string> {
    const saved = await this.prisma.oAuthState.findUnique({ where: { state } });
    // Se borra siempre: el state es de un solo uso.
    if (saved) await this.prisma.oAuthState.delete({ where: { state } });
    if (!saved || saved.expiresAt < new Date()) {
      throw new BadRequestException(
        'El enlace de autorización venció. Volvé a intentarlo.',
      );
    }
    const tokens = await this.provider.exchangeCode(code, this.redirectUri);
    await this.save(saved.businessId, tokens, {
      connectedById: saved.userId,
      connectedAt: new Date(),
    });
    return saved.businessId;
  }

  async status(businessId: string) {
    const c = await this.prisma.merchantPaymentConnection.findUnique({
      where: { businessId },
    });
    if (!c)
      return { status: 'DISCONNECTED' as const, provider: this.provider.name };
    return {
      status: c.status,
      provider: c.provider,
      // Se muestra solo el final del id de la cuenta.
      account: c.providerUserId ? `•••${c.providerUserId.slice(-4)}` : null,
      liveMode: c.liveMode,
      connectedAt: c.connectedAt,
      lastSyncAt: c.lastSyncAt,
      lastError: c.lastError,
    };
  }

  /** Desvincula y borra los tokens. Los turnos que esperaban un pago se liberan. */
  async disconnect(businessId: string) {
    await this.prisma.$transaction(async (tx) => {
      const pending = await tx.payment.findMany({
        where: { businessId, status: { in: ['PENDING', 'REJECTED'] } },
        select: { id: true, bookingId: true, orderId: true },
      });
      await tx.payment.updateMany({
        where: { id: { in: pending.map((p) => p.id) } },
        data: { status: 'CANCELED', statusDetail: 'merchant_disconnected' },
      });
      await tx.booking.updateMany({
        where: {
          id: { in: ids(pending.map((p) => p.bookingId)) },
          status: 'PENDING',
        },
        data: { status: 'CANCELED' },
      });
      await tx.order.updateMany({
        where: {
          id: { in: ids(pending.map((p) => p.orderId)) },
          status: 'PENDING_PAYMENT',
        },
        data: { status: 'CANCELED' },
      });
      await tx.business.update({
        where: { id: businessId },
        data: { onlinePaymentMode: 'OFF' },
      });
      await tx.merchantPaymentConnection.updateMany({
        where: { businessId },
        data: {
          status: 'DISCONNECTED',
          accessTokenEnc: null,
          refreshTokenEnc: null,
          tokenExpiresAt: null,
          lastError: null,
        },
      });
    });
    return this.status(businessId);
  }

  async isConnected(businessId: string) {
    const c = await this.prisma.merchantPaymentConnection.findUnique({
      where: { businessId },
      select: { status: true },
    });
    return c?.status === 'CONNECTED';
  }

  /** Token vigente del negocio (renovándolo si está por vencer). Nunca sale del backend. */
  async accessToken(businessId: string): Promise<string> {
    const c = await this.prisma.merchantPaymentConnection.findUnique({
      where: { businessId },
    });
    if (!c || c.status !== 'CONNECTED' || !c.accessTokenEnc) {
      throw new ServiceUnavailableException(
        'El negocio no tiene Mercado Pago conectado',
      );
    }
    if (
      c.tokenExpiresAt &&
      c.tokenExpiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS
    ) {
      return this.refresh(c);
    }
    return this.cipher.decrypt(c.accessTokenEnc);
  }

  /** Registra que el proveedor rechazó el token: el dueño tiene que reconectar. */
  async markAuthError(businessId: string, message: string) {
    await this.prisma.merchantPaymentConnection.updateMany({
      where: { businessId },
      data: { status: 'ERROR', lastError: message },
    });
  }

  async touch(businessId: string) {
    await this.prisma.merchantPaymentConnection.updateMany({
      where: { businessId },
      data: { lastSyncAt: new Date() },
    });
  }

  /** Renueva por adelantado los tokens que vencen pronto. */
  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async refreshExpiring() {
    const due = await this.prisma.merchantPaymentConnection.findMany({
      where: {
        status: 'CONNECTED',
        tokenExpiresAt: { lt: new Date(Date.now() + REFRESH_MARGIN_MS) },
      },
    });
    for (const c of due) await this.refresh(c).catch(() => undefined);
  }

  private async refresh(c: MerchantPaymentConnection): Promise<string> {
    try {
      const tokens = await this.provider.refresh(
        this.cipher.decrypt(c.refreshTokenEnc!),
      );
      await this.save(c.businessId, tokens, {});
      return tokens.accessToken;
    } catch (e) {
      if (e instanceof MerchantAuthError)
        await this.markAuthError(c.businessId, e.message);
      this.logger.warn(
        `No se pudo renovar el token del negocio ${c.businessId}: ${(e as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'La conexión con Mercado Pago necesita reconectarse',
      );
    }
  }

  private async save(
    businessId: string,
    tokens: OAuthTokens,
    extra: { connectedById?: string; connectedAt?: Date },
  ) {
    const data = {
      provider: this.provider.name,
      status: 'CONNECTED' as const,
      providerUserId: tokens.providerUserId,
      accessTokenEnc: this.cipher.encrypt(tokens.accessToken),
      refreshTokenEnc: this.cipher.encrypt(tokens.refreshToken),
      tokenExpiresAt: tokens.expiresAt,
      liveMode: tokens.liveMode,
      lastSyncAt: new Date(),
      lastError: null,
      ...extra,
    };
    await this.prisma.merchantPaymentConnection.upsert({
      where: { businessId },
      update: data,
      create: { businessId, ...data },
    });
  }
}

const ids = (values: (string | null)[]) =>
  values.filter((v): v is string => v !== null);
