import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { CustomersService } from './customers.service';
import {
  CreateCustomerDto,
  SearchCustomersQuery,
  UpdateCustomerDto,
} from './dto/customer.dto';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  search(@Tenant() t: TenantContext, @Query() query: SearchCustomersQuery) {
    return this.customers.search(t.businessId, query.q);
  }

  @Get(':id')
  detail(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.detail(t.businessId, id);
  }

  @Roles(...FRONT_DESK)
  @Post()
  create(@Tenant() t: TenantContext, @Body() dto: CreateCustomerDto) {
    return this.customers.create(t.businessId, dto);
  }

  @Roles(...FRONT_DESK)
  @Patch(':id')
  update(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customers.update(t.businessId, id, dto);
  }
}
