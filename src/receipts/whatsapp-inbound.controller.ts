import { BusinessWhatsApp } from '../notifications/whatsapp-business';
import { whatsappCloud, whatsappMode } from '../notifications/whatsapp-mode';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { toWhatsAppNumber } from '../notifications/templates';
import { PrismaService } from '../prisma/prisma.service';
import { ReceiptsService } from './receipts.service';
import {
  inboundFiles,
  CloudApiWhatsAppMedia,
  validMetaSignature,
  WHATSAPP_MEDIA,
  type InboundFile,
  type WhatsAppMedia,
} from './whatsapp-inbound';

/**
 * En Cloud se identifica al negocio por el número receptor.
 * WHATSAPP_VERIFY_TOKEN (alta del webhook) y WHATSAPP_APP_SECRET (firma).
 */
@Controller('webhooks/whatsapp')
export class WhatsAppInboundController {
  private readonly logger = new Logger(WhatsAppInboundController.name);

  constructor(
    private readonly wa: BusinessWhatsApp,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly receipts: ReceiptsService,
    @Inject(WHATSAPP_MEDIA) private readonly media: WhatsAppMedia,
  ) {}

  /** Verificación del webhook al darlo de alta en Meta. */
  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    const expected = this.config.get<string>('WHATSAPP_VERIFY_TOKEN');
    if (mode !== 'subscribe' || !expected || token !== expected)
      throw new ForbiddenException();
    return challenge;
  }

  @Post()
  @HttpCode(200)
  receive(@Req() req: Request & { rawBody?: Buffer }, @Body() body: unknown) {
    const secret = this.config.get<string>('WHATSAPP_APP_SECRET');
    if (
      !secret ||
      !validMetaSignature(
        req.rawBody,
        req.header('x-hub-signature-256'),
        secret,
      )
    )
      throw new UnauthorizedException('Firma inválida');
    // Meta espera una respuesta rápida: la lectura sigue en segundo plano.
    for (const file of inboundFiles(body))
      void this.handle(file).catch((e: Error) =>
        this.logger.warn(`Mensaje ${file.messageId}: ${e.message}`),
      );
    return { ok: true };
  }

  private async handle(file: InboundFile) {
    // Modo comercio: el negocio sale del número que recibió el mensaje.
    // Modo plataforma: del último aviso que Saldix le mandó a ese cliente.
    const perBusiness =
      whatsappCloud(this.config) && whatsappMode(this.config) === 'comercio';
    const account = perBusiness ? await this.wa.inbound(file.phoneId) : null;
    if (perBusiness && !account) return;
    // Meta reintenta avisos: cada mensaje se procesa una sola vez.
    try {
      await this.prisma.webhookEvent.create({
        data: {
          provider: 'whatsapp',
          eventKey: file.messageId,
          topic: 'message',
          resourceId: file.messageId,
          payload: {},
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return;
      throw e;
    }
    const phone = toWhatsAppNumber(file.from) ?? file.from;
    const last = await this.prisma.notification.findFirst({
      where: {
        ...(account ? { businessId: account.businessId } : {}),
        channel: 'WHATSAPP',
        recipient: phone,
        status: { in: ['SENT', 'QUEUED'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { businessId: true },
    });
    if (!last) {
      this.logger.warn(
        'Comprobante de un número sin recordatorios previos: se descarta',
      );
      return;
    }
    const { data, mimeType } = await (
      account ? new CloudApiWhatsAppMedia(account.token) : this.media
    ).download(file.mediaId);
    await this.receipts.create(last.businessId, {
      source: 'WHATSAPP',
      data,
      mimeType: file.mimeType?.split(';')[0] ?? mimeType,
      fromPhone: phone,
    });
    await this.prisma.webhookEvent.updateMany({
      where: { provider: 'whatsapp', eventKey: file.messageId },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
  }
}
