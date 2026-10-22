import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { CustomersService } from './customers.service';
import { CreateCustomerDto, SearchCustomersQuery } from './dto/customer.dto';

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  search(@Tenant() t: TenantContext, @Query() query: SearchCustomersQuery) {
    return this.customers.search(t.businessId, query.q);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.RECEPTIONIST)
  @Post()
  create(@Tenant() t: TenantContext, @Body() dto: CreateCustomerDto) {
    return this.customers.create(t.businessId, dto);
  }
}
