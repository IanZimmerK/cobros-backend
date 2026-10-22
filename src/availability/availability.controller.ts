import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { AvailabilityService } from './availability.service';
import {
  CreateBlockDto,
  RangeQuery,
  ReplaceRulesDto,
  SlotsQuery,
  TargetQuery,
} from './dto/availability.dto';

const MANAGERS = [MemberRole.OWNER, MemberRole.ADMIN];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('availability-rules')
  listRules(@Tenant() t: TenantContext, @Query() query: TargetQuery) {
    return this.availability.listRules(t.businessId, query);
  }

  @Roles(...MANAGERS)
  @Put('availability-rules')
  replaceRules(@Tenant() t: TenantContext, @Body() dto: ReplaceRulesDto) {
    return this.availability.replaceRules(t.businessId, dto);
  }

  @Get('time-blocks')
  listBlocks(@Tenant() t: TenantContext, @Query() range: RangeQuery) {
    return this.availability.listBlocks(t.businessId, range);
  }

  @Roles(...MANAGERS, MemberRole.RECEPTIONIST)
  @Post('time-blocks')
  createBlock(@Tenant() t: TenantContext, @Body() dto: CreateBlockDto) {
    return this.availability.createBlock(t.businessId, dto);
  }

  @Roles(...MANAGERS, MemberRole.RECEPTIONIST)
  @Delete('time-blocks/:id')
  @HttpCode(204)
  deleteBlock(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.availability.deleteBlock(t.businessId, id);
  }

  @Get('availability')
  slots(@Tenant() t: TenantContext, @Query() query: SlotsQuery) {
    return this.availability.slots(t.businessId, query);
  }
}
