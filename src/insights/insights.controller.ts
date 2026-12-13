import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { IsBoolean, IsOptional } from 'class-validator';
import { Roles } from '../tenancy/roles.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { InsightsService } from './insights.service';
import { StatementService } from './statement.service';

class StatementLinkDto {
  /** true genera un link nuevo y deja sin efecto el anterior. */
  @IsOptional() @IsBoolean() renew?: boolean;
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly statements: StatementService,
  ) {}

  @Get('insights/scores')
  scores(@Tenant() t: TenantContext) {
    return this.insights.scoreList(t.businessId);
  }

  @Get('insights/projection')
  projection(@Tenant() t: TenantContext) {
    return this.insights.projection(t.businessId);
  }

  /** Link del estado de cuenta para mandarle al cliente. */
  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @HttpCode(200)
  @Post('customers/:customerId/statement-link')
  statementLink(
    @Tenant() t: TenantContext,
    @Param('customerId', ParseUUIDPipe) id: string,
    @Body() dto: StatementLinkDto,
  ) {
    return this.statements.link(t.businessId, id, dto.renew);
  }

  @Get('customers/:customerId/score')
  score(
    @Tenant() t: TenantContext,
    @Param('customerId', ParseUUIDPipe) id: string,
  ) {
    return this.insights.customerScore(t.businessId, id);
  }
}
