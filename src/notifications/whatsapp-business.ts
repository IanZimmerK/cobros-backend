import { Cron } from '@nestjs/schedule';
import {
  states,
  type Template,
  payload,
  usage,
  reserve,
} from './whatsapp-controls';
import { toWhatsAppNumber } from './templates';
import { whatsappMode } from './whatsapp-mode';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MemberRole, Prisma } from '@prisma/client';
import {
  Matches,
  MaxLength,
  IsString,
  IsInt,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { TokenCipher } from '../common/token-cipher';
import { TEMPLATES, type TemplateName } from '../reminders/templates';
import {
  CloudApiWhatsAppSender,
  MetaRejected,
  type WhatsAppMessage,
} from './senders/senders';
import { hasWhatsApp } from '../billing/pricing';

class ConnectDto {
  @IsString() @MaxLength(4096) @Matches(/^\S+$/) code!: string;
  @Matches(/^\d{1,32}$/) phoneId!: string;
  @Matches(/^\d{1,32}$/) wabaId!: string;
}
class BudgetDto {
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(10000000) cents!:
    number | null;
}
function available(report: Record<string, string>) {
  return Object.keys(report).filter((k) => report[k] === 'APPROVED');
}
export function approved(rows: Template[]) {
  return available(states(rows));
}
@Injectable()
export class BusinessWhatsApp {
  constructor(
    private db: PrismaService,
    private config: ConfigService,
  ) {}
  private get cipher() {
    return new TokenCipher(this.config.getOrThrow('TOKEN_ENCRYPTION_KEY'));
  }
  /** Vinculación propia de cada negocio: solo en modo comercio. */
  private get cloud() {
    return (
      this.config.get('WHATSAPP_PROVIDER') === 'cloud' &&
      whatsappMode(this.config) === 'comercio'
    );
  }
  private get unit() {
    const v = Number(this.config.get('WHATSAPP_ESTIMATE_USD_MILLIS', '26'));
    if (!Number.isSafeInteger(v) || v < 1 || v > 100000)
      throw new ServiceUnavailableException(
        'Revisá la tarifa estimada de WhatsApp.',
      );
    return v;
  }
  async status(businessId: string) {
    const sub = await this.db.businessSubscription.findUnique({
      where: { businessId },
      include: { plan: true },
    });
    const eligible =
      !!sub &&
      !['suspended', 'canceled'].includes(sub.status) &&
      hasWhatsApp(sub.plan, sub.whatsappAddon);
    const appId = this.config.get<string>('WHATSAPP_APP_ID');
    const configId = this.config.get<string>('WHATSAPP_CONFIG_ID');
    const configured =
      this.cloud &&
      appId &&
      configId &&
      this.config.get<string>('WHATSAPP_APP_SECRET') &&
      Buffer.from(
        this.config.get<string>('TOKEN_ENCRYPTION_KEY') || '',
        'base64',
      ).length === 32;
    const connection = await this.db.whatsAppConnection.findUnique({
      where: { businessId },
      select: { displayPhone: true, templates: true, templateStates: true },
    });
    const business = connection
      ? await this.db.business.findUniqueOrThrow({
          where: { id: businessId },
          select: {
            timezone: true,
            ownerWhatsapp: true,
            waMonth: true,
            waCount: true,
            waSpendMillis: true,
            waBudgetCents: true,
          },
        })
      : null;
    return {
      mode: whatsappMode(this.config),
      usage: business ? usage(business, this.unit) : null,
      testPhone: business ? toWhatsAppNumber(business.ownerWhatsapp) : null,
      eligible,
      setup: configured && eligible ? { appId, configId } : null,
      connection,
      expected: Object.keys(TEMPLATES),
    };
  }
  async ready(businessId: string, template?: string) {
    const row = await this.db.whatsAppConnection.findUnique({
      where: { businessId },
      select: { templates: true },
    });
    return (
      !!row &&
      (template ? row.templates.includes(template) : row.templates.length > 0)
    );
  }
  async send(msg: WhatsAppMessage) {
    if (!msg.businessId) throw new Error('Falta el negocio');
    const row = await this.db.whatsAppConnection.findUnique({
      where: { businessId: msg.businessId },
    });
    if (!row?.templates.includes(msg.template))
      throw new Error('Revisá la plantilla en Meta');
    const token = this.cipher.decrypt(row.tokenEnc);
    const unit = this.unit;
    const month = await reserve(this.db, msg.businessId, unit);
    try {
      return await new CloudApiWhatsAppSender(token, row.phoneId, 'es_AR').send(
        msg,
      );
    } catch (e) {
      if (e instanceof MetaRejected)
        await this.db.business.updateMany({
          where: {
            id: msg.businessId,
            waMonth: month,
            waCount: { gt: 0 },
            waSpendMillis: { gte: unit },
          },
          data: {
            waCount: { decrement: 1 },
            waSpendMillis: { decrement: unit },
          },
        });
      throw e;
    }
  }
  async inbound(phoneId?: string) {
    if (!this.cloud || !phoneId) return null;
    const row = await this.db.whatsAppConnection.findUnique({
      where: { phoneId },
    });
    if (!row || !(await this.status(row.businessId)).eligible) return null;
    return {
      businessId: row.businessId,
      token: this.cipher.decrypt(row.tokenEnc),
    };
  }
  private async graph<T>(
    path: string,
    token?: string,
    body?: URLSearchParams | string,
  ): Promise<T> {
    const res = await fetch('https://graph.facebook.com/v25.0/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(typeof body === 'string'
          ? { 'Content-Type': 'application/json' }
          : {}),
      },
      body,
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new ServiceUnavailableException(
        'Meta no respondió. Volvé a intentar.',
      );
    });
    if (!res.ok)
      throw new BadRequestException(
        'Meta rechazó el paso ' +
          path.split('?')[0].split('/').pop() +
          '. Revisá los permisos y la cuenta seleccionada.',
      );
    return (await res.json()) as T;
  }
  private async templates(id: string, token: string) {
    const rows: Template[] = [];
    let cursor = '';
    for (let i = 0; i < 20; i++) {
      const response = await this.graph<{
        data: Template[];
        paging?: { next?: string; cursors?: { after?: string } };
      }>(
        id +
          '/message_templates?fields=name,status,language,category,components&limit=100' +
          cursor,
        token,
      );
      rows.push(...response.data);
      if (!response.paging?.next) return states(rows);
      if (!response.paging.cursors?.after) break;
      cursor = '&after=' + encodeURIComponent(response.paging.cursors.after);
    }
    throw new ServiceUnavailableException(
      'Meta devolvió una lista incompleta.',
    );
  }
  async connect(businessId: string, d: ConnectDto) {
    const { setup } = await this.status(businessId);
    if (!setup)
      throw new ForbiddenException('La vinculación no está disponible.');
    const { access_token: token } = await this.graph<{ access_token: string }>(
      'oauth/access_token',
      undefined,
      new URLSearchParams({
        client_id: setup.appId,
        client_secret: this.config.getOrThrow<string>('WHATSAPP_APP_SECRET'),
        code: d.code,
      }),
    );
    if (!token) throw new BadRequestException('Autorización incompleta');
    const phones = await this.graph<{
      data: {
        id: string;
        display_phone_number: string;
        code_verification_status: string;
      }[];
    }>(
      d.wabaId +
        '/phone_numbers?fields=id,display_phone_number,code_verification_status&limit=100',
      token,
    );
    const phone = phones.data.find(
      (p) => p.id === d.phoneId && p.code_verification_status === 'VERIFIED',
    );
    if (!phone)
      throw new BadRequestException(
        'Seleccioná un número verificado de esta cuenta.',
      );
    const templateStates = await this.templates(d.wabaId, token);
    const data = {
      businessId,
      wabaId: d.wabaId,
      phoneId: d.phoneId,
      displayPhone: phone.display_phone_number,
      templates: available(templateStates),
      templateStates,
      tokenEnc: this.cipher.encrypt(token),
    };
    // Primero se reserva el número (único por negocio) y recién después se
    // suscribe la app a la cuenta de Meta: si el número ya está vinculado a
    // otro negocio, no queda una suscripción colgada.
    try {
      await this.db.whatsAppConnection.create({ data });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException(
          'El número o negocio ya tiene una vinculación.',
        );
      throw e;
    }
    try {
      await this.graph(
        d.wabaId + '/subscribed_apps',
        token,
        new URLSearchParams(),
      );
    } catch (e) {
      await this.db.whatsAppConnection.deleteMany({
        where: { businessId, phoneId: d.phoneId },
      });
      throw e;
    }
    const report = await this.provisionMissing(d.wabaId, token, templateStates);
    await this.saveReport(businessId, d.phoneId, report);
    return this.status(businessId);
  }
  private async provisionMissing(
    id: string,
    token: string,
    report: Record<string, string>,
  ) {
    const result = { ...report };
    await Promise.all(
      Object.keys(report).map(async (key) => {
        if (report[key] !== 'MISSING' || key === 'resumen_diario_duenio')
          return;
        try {
          await this.graph(
            id + '/message_templates',
            token,
            JSON.stringify(payload(key as TemplateName)),
          );
          result[key] = 'PENDING';
        } catch {
          result[key] = 'SUBMISSION_FAILED';
        }
      }),
    );
    return result;
  }
  private async saveReport(
    businessId: string,
    phoneId: string,
    templateStates: Record<string, string>,
  ) {
    await this.db.whatsAppConnection.updateMany({
      where: { businessId, phoneId },
      data: { templateStates, templates: available(templateStates) },
    });
  }
  @Cron('0 8,38 * * * *', { waitForCompletion: true })
  async sync() {
    if (!this.cloud) return;
    const rows = await this.db.whatsAppConnection.findMany({
      select: { businessId: true },
    });
    for (const row of rows) {
      try {
        await this.refresh(row.businessId);
      } catch {
        continue;
      }
    }
  }
  async refresh(businessId: string, create = false) {
    const row = await this.db.whatsAppConnection.findUnique({
      where: { businessId },
    });
    if (!row || !(await this.status(businessId)).setup)
      throw new ForbiddenException();
    const token = this.cipher.decrypt(row.tokenEnc);
    const report = await this.templates(row.wabaId, token);
    await this.saveReport(
      businessId,
      row.phoneId,
      create ? await this.provisionMissing(row.wabaId, token, report) : report,
    );

    return this.status(businessId);
  }
  async budget(businessId: string, d: BudgetDto) {
    await this.db.business.update({
      where: { id: businessId },
      data: { waBudgetCents: d.cents },
    });
    return this.status(businessId);
  }
  async test(businessId: string) {
    const { setup, testPhone, connection } = await this.status(businessId);
    if (!setup || !connection) throw new ForbiddenException();
    if (!testPhone || toWhatsAppNumber(connection.displayPhone) === testPhone)
      throw new BadRequestException(
        'Guardá un WhatsApp del titular distinto del número vinculado.',
      );
    if (!connection.templates.includes('recibo_pago'))
      throw new BadRequestException('Falta aprobar la plantilla de recibo.');
    try {
      await this.send({
        businessId,
        to: testPhone,
        template: 'recibo_pago',
        params: ['PRUEBA', 'Saldix (simulación)', '0,00', '0,00'],
      });
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new ServiceUnavailableException(
        'No pudimos confirmar la prueba. Revisá Meta antes de reintentar.',
      );
    }
    return { accepted: true };
  }
  async disconnect(businessId: string) {
    await this.db.$transaction([
      this.db.whatsAppConnection.deleteMany({ where: { businessId } }),
      this.db.notification.updateMany({
        where: { businessId, channel: 'WHATSAPP', status: 'QUEUED' },
        data: { status: 'SKIPPED', lastError: 'Número desvinculado' },
      }),
    ]);
    return this.status(businessId);
  }
}
@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/whatsapp')
export class WhatsAppController {
  constructor(private wa: BusinessWhatsApp) {}
  @Get() status(@Tenant() t: TenantContext) {
    return this.wa.status(t.businessId);
  }
  @Roles(MemberRole.OWNER) @Post('connect') connect(
    @Tenant() t: TenantContext,
    @Body() dto: ConnectDto,
  ) {
    return this.wa.connect(t.businessId, dto);
  }
  @Roles(MemberRole.OWNER) @Post('refresh') refresh(
    @Tenant() t: TenantContext,
  ) {
    return this.wa.refresh(t.businessId);
  }
  @Roles(MemberRole.OWNER) @Post('provision') provision(
    @Tenant() t: TenantContext,
  ) {
    return this.wa.refresh(t.businessId, true);
  }
  @Roles(MemberRole.OWNER) @Post('budget') budget(
    @Tenant() t: TenantContext,
    @Body() d: BudgetDto,
  ) {
    return this.wa.budget(t.businessId, d);
  }
  @Roles(MemberRole.OWNER) @Post('test') test(@Tenant() t: TenantContext) {
    return this.wa.test(t.businessId);
  }
  @Roles(MemberRole.OWNER) @Post('disconnect') disconnect(
    @Tenant() t: TenantContext,
  ) {
    return this.wa.disconnect(t.businessId);
  }
}
