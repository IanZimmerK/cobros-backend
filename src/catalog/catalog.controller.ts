import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { CatalogService } from './catalog.service';
import {
  CreateBranchDto,
  CreateResourceDto,
  CreateServiceDto,
  CreateStaffDto,
  UpdateBranchDto,
  UpdateResourceDto,
  UpdateServiceDto,
  UpdateStaffDto,
} from './dto/catalog.dto';

const MANAGERS = [MemberRole.OWNER, MemberRole.ADMIN];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('branches')
  listBranches(@Tenant() t: TenantContext) {
    return this.catalog.listBranches(t.businessId);
  }

  @Roles(...MANAGERS)
  @Post('branches')
  createBranch(@Tenant() t: TenantContext, @Body() dto: CreateBranchDto) {
    return this.catalog.createBranch(t.businessId, dto);
  }

  @Roles(...MANAGERS)
  @Patch('branches/:id')
  updateBranch(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.catalog.updateBranch(t.businessId, id, dto);
  }

  @Get('services')
  listServices(@Tenant() t: TenantContext) {
    return this.catalog.listServices(t.businessId);
  }

  @Roles(...MANAGERS)
  @Post('services')
  createService(@Tenant() t: TenantContext, @Body() dto: CreateServiceDto) {
    return this.catalog.createService(t.businessId, dto);
  }

  @Roles(...MANAGERS)
  @Patch('services/:id')
  updateService(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceDto,
  ) {
    return this.catalog.updateService(t.businessId, id, dto);
  }

  @Get('staff')
  listStaff(@Tenant() t: TenantContext) {
    return this.catalog.listStaff(t.businessId);
  }

  @Roles(...MANAGERS)
  @Post('staff')
  createStaff(@Tenant() t: TenantContext, @Body() dto: CreateStaffDto) {
    return this.catalog.createStaff(t.businessId, dto);
  }

  @Roles(...MANAGERS)
  @Patch('staff/:id')
  updateStaff(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffDto,
  ) {
    return this.catalog.updateStaff(t.businessId, id, dto);
  }

  @Get('resources')
  listResources(@Tenant() t: TenantContext) {
    return this.catalog.listResources(t.businessId);
  }

  @Roles(...MANAGERS)
  @Post('resources')
  createResource(@Tenant() t: TenantContext, @Body() dto: CreateResourceDto) {
    return this.catalog.createResource(t.businessId, dto);
  }

  @Roles(...MANAGERS)
  @Patch('resources/:id')
  updateResource(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateResourceDto,
  ) {
    return this.catalog.updateResource(t.businessId, id, dto);
  }
}
