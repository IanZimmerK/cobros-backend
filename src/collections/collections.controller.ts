import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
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
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import {
  AllocateDto,
  IgnorePaymentDto,
  ListPaymentsQuery,
  ManualPaymentDto,
} from './dto/payment.dto';
import { ReconciliationService } from './reconciliation.service';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

const customerRef = { select: { id: true, firstName: true, lastName: true } };

/** Ingresos de dinero y bandeja "por revisar". */
@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/payments')
export class CollectionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() q: ListPaymentsQuery) {
    return this.prisma.payment.findMany({
      where: {
        businessId: t.businessId,
        matchStatus:
          q.queue === 'review' ? { in: ['UNMATCHED', 'PARTIAL'] } : q.status,
        ...(q.customerId && { customerId: q.customerId }),
      },
      include: {
        customer: customerRef,
        allocations: {
          where: { reversedAt: null },
          select: {
            id: true,
            amountCents: true,
            method: true,
            debt: {
              select: { id: true, concept: true, customer: customerRef },
            },
          },
        },
      },
      orderBy: { receivedAt: 'desc' },
      take: 200,
    });
  }

  /** Para el aviso de la bandeja: cuántos ingresos faltan revisar. */
  @Get('summary')
  async summary(@Tenant() t: TenantContext) {
    const pending = await this.prisma.payment.aggregate({
      where: {
        businessId: t.businessId,
        matchStatus: { in: ['UNMATCHED', 'PARTIAL'] },
      },
      _sum: { amountCents: true, allocatedCents: true },
      _count: true,
    });
    return {
      pendingCount: pending._count,
      pendingCents:
        (pending._sum.amountCents ?? 0) - (pending._sum.allocatedCents ?? 0),
    };
  }

  /** Detalle de un ingreso con sus imputaciones y sugerencias de deudas. */
  @Get(':id')
  async detail(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { id, businessId: t.businessId },
      include: {
        customer: customerRef,
        allocations: {
          orderBy: { createdAt: 'asc' },
          include: {
            debt: {
              select: {
                id: true,
                concept: true,
                expectedCents: true,
                customer: customerRef,
              },
            },
          },
        },
      },
    });
    if (!payment) throw new NotFoundException('Pago inexistente');
    const suggestions =
      payment.matchStatus === 'MATCHED'
        ? []
        : await this.reconciliation.suggestionsFor(payment);
    const debtIds = [...new Set(suggestions.flatMap((s) => s.debtIds))];
    const debts = await this.prisma.debt.findMany({
      where: { id: { in: debtIds } },
      select: {
        id: true,
        concept: true,
        expectedCents: true,
        paidCents: true,
        dueDate: true,
        externalRef: true,
        customer: customerRef,
      },
    });
    return {
      ...payment,
      suggestions: suggestions.map((s) => ({
        ...s,
        debts: s.debtIds.map((d) => debts.find((x) => x.id === d)!),
      })),
    };
  }

  /** Pago en efectivo u otro medio, opcionalmente imputado a deudas. */
  @Roles(...FRONT_DESK)
  @Post()
  create(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: ManualPaymentDto,
  ) {
    return this.reconciliation.createManualPayment(t.businessId, user.sub, {
      requestId: dto.requestId,
      amountCents: dto.amountCents,
      receivedAt: dto.receivedAt ? new Date(dto.receivedAt) : undefined,
      customerId: dto.customerId,
      notes: dto.notes,
      allocations: dto.allocations,
    });
  }

  @Roles(...FRONT_DESK)
  @HttpCode(200)
  @Post(':id/allocate')
  allocate(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AllocateDto,
  ) {
    return this.reconciliation.allocate(
      t.businessId,
      user.sub,
      id,
      dto.items,
      'MANUAL',
    );
  }

  @Roles(...FRONT_DESK)
  @HttpCode(200)
  @Post(':id/ignore')
  ignore(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IgnorePaymentDto,
  ) {
    return this.reconciliation.setIgnored(
      t.businessId,
      user.sub,
      id,
      dto.ignored,
    );
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @HttpCode(200)
  @Post('allocations/:allocationId/reverse')
  reverse(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
  ) {
    return this.reconciliation.reverse(t.businessId, user.sub, allocationId);
  }
}
