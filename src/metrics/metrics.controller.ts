import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { Matches } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { MetricsService } from './metrics.service';

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

class MetricsQuery {
  @Matches(LOCAL_DATE) from!: string;
  @Matches(LOCAL_DATE) to!: string;
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Roles(MemberRole.OWNER, MemberRole.ADMIN)
@Controller('businesses/:businessId/metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  summary(@Tenant() t: TenantContext, @Query() q: MetricsQuery) {
    return this.metrics.summary(t.businessId, q.from, q.to);
  }
}
