import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { IsIn, IsOptional, Matches } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequiresFeature } from '../subscriptions/subscription-access';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { csvMoney, toCsv } from './csv';
import { type GroupBy, ReportsService } from './reports.service';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

class ReportQuery {
  @Matches(LOCAL_DATE) from!: string;
  @Matches(LOCAL_DATE) to!: string;
  @IsOptional() @IsIn(['json', 'csv']) format?: 'json' | 'csv';
}

class RevenueQuery extends ReportQuery {
  @IsOptional() @IsIn(['day', 'week', 'month']) groupBy?: GroupBy;
}

const SOURCES = {
  services: 'Servicios',
  products: 'Productos',
  accounts: 'Cuentas corrientes',
  other: 'Otros',
};
const METHODS = {
  CASH: 'Efectivo',
  CARD: 'Tarjeta',
  TRANSFER: 'Transferencia',
  MERCADOPAGO: 'Mercado Pago',
  OTHER: 'Otro',
};

@UseGuards(JwtAuthGuard, TenantGuard)
@Roles(MemberRole.OWNER, MemberRole.ADMIN)
@RequiresFeature('reports')
@Controller('businesses/:businessId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('staff')
  async staff(
    @Tenant() t: TenantContext,
    @Query() q: ReportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rows = await this.reports.byStaff(t.businessId, q.from, q.to);
    if (q.format !== 'csv') return rows;
    return this.csv(
      res,
      `profesionales_${q.from}_${q.to}`,
      toCsv(
        [
          'Nombre',
          'Tipo',
          'Turnos',
          'Atendidos',
          'Ausentes',
          'Cancelados',
          'Ausentismo %',
          'Horas reservadas',
          'Horas ofrecidas',
          'Ocupación %',
          'Ingresos',
        ],
        rows.map((r) => [
          r.name,
          r.kind === 'staff' ? 'Profesional' : 'Recurso',
          r.bookings,
          r.completed,
          r.noShow,
          r.canceled,
          r.noShowRate,
          r.bookedHours,
          r.offeredHours,
          r.occupancy,
          csvMoney(r.revenueCents),
        ]),
      ),
    );
  }

  @Get('services')
  async services(
    @Tenant() t: TenantContext,
    @Query() q: ReportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rows = await this.reports.byService(t.businessId, q.from, q.to);
    if (q.format !== 'csv') return rows;
    return this.csv(
      res,
      `servicios_${q.from}_${q.to}`,
      toCsv(
        [
          'Servicio',
          'Turnos',
          'Atendidos',
          'Cancelados',
          'Cancelación %',
          'Ingresos',
          'Ticket promedio',
        ],
        rows.map((r) => [
          r.name,
          r.bookings,
          r.completed,
          r.canceled,
          r.cancellationRate,
          csvMoney(r.revenueCents),
          csvMoney(r.averageTicketCents),
        ]),
      ),
    );
  }

  @Get('revenue')
  async revenue(
    @Tenant() t: TenantContext,
    @Query() q: RevenueQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.reports.revenue(
      t.businessId,
      q.from,
      q.to,
      q.groupBy ?? 'day',
    );
    if (q.format !== 'csv') return report;
    return this.csv(
      res,
      `ingresos_${q.from}_${q.to}`,
      toCsv(
        [
          'Período',
          'Ingresos',
          'Egresos',
          'Neto',
          ...Object.values(METHODS),
          ...Object.values(SOURCES),
        ],
        report.rows.map((r) => [
          r.period,
          csvMoney(r.incomeCents),
          csvMoney(r.expenseCents),
          csvMoney(r.netCents),
          ...Object.keys(METHODS).map((m) => csvMoney(r.byMethod[m] ?? 0)),
          ...Object.keys(SOURCES).map((s) => csvMoney(r.bySource[s] ?? 0)),
        ]),
      ),
    );
  }

  private csv(res: Response, name: string, body: string) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    return body;
  }
}
