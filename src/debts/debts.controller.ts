import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { DebtsService } from './debts.service';
import {
  CancelDebtDto,
  CreateDebtDto,
  ListDebtsQuery,
  MonthlyCloseDto,
} from './dto/debt.dto';
import { ConfirmImportDto, PreviewImportDto } from './import/import.dto';
import { DebtImportService } from './import/import.service';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/debts')
export class DebtsController {
  constructor(
    private readonly debts: DebtsService,
    private readonly importer: DebtImportService,
  ) {}

  /** Lee una planilla y muestra qué se importaría. No guarda nada. */
  @Roles(...FRONT_DESK)
  @HttpCode(200)
  @Post('import/preview')
  previewImport(@Body() dto: PreviewImportDto) {
    return this.importer.preview(dto);
  }

  /** Crea clientes y deudas con las filas aceptadas en la vista previa. */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Post('import')
  confirmImport(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: ConfirmImportDto,
  ) {
    return this.importer.confirm(t.businessId, user.sub, dto);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Get('aging')
  aging(@Tenant() t: TenantContext) {
    return this.debts.aging(t.businessId);
  }

  @Get()
  list(@Tenant() t: TenantContext, @Query() query: ListDebtsQuery) {
    return this.debts.list(t.businessId, query);
  }

  /** Cierre de mes: agrupa las deudas del mes de cada cliente en un resumen. */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @HttpCode(200)
  @Post('monthly-close')
  monthlyClose(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: MonthlyCloseDto,
  ) {
    return this.debts.monthlyClose(t.businessId, user.sub, dto);
  }

  @Get('summary')
  summary(@Tenant() t: TenantContext) {
    return this.debts.summary(t.businessId);
  }

  @Get(':id')
  detail(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.debts.detail(t.businessId, id);
  }

  @Roles(...FRONT_DESK)
  @Post()
  create(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateDebtDto,
  ) {
    return this.debts.create(t.businessId, user.sub, dto);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Post(':id/cancel')
  cancel(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDebtDto,
  ) {
    return this.debts.cancel(t.businessId, user.sub, id, dto.reason);
  }
}
