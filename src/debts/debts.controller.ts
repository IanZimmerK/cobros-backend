import {
  Body,
  Controller,
  Get,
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
import { CancelDebtDto, CreateDebtDto, ListDebtsQuery } from './dto/debt.dto';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/debts')
export class DebtsController {
  constructor(private readonly debts: DebtsService) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() query: ListDebtsQuery) {
    return this.debts.list(t.businessId, query);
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
