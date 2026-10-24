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
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import {
  CreateCustomBusinessDto,
  CreateLeadDto,
  LeadsQuery,
  UpdateLeadDto,
} from './dto/enterprise.dto';
import { EnterpriseService } from './enterprise.service';
import { SuperAdminGuard } from './super-admin.guard';

/** Formulario público de contacto comercial (Enterprise). */
@Controller('public')
export class PublicLeadsController {
  constructor(private readonly enterprise: EnterpriseService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('enterprise-leads')
  create(@Body() dto: CreateLeadDto) {
    return this.enterprise.createLead(dto);
  }
}

@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('admin')
export class EnterpriseAdminController {
  constructor(private readonly enterprise: EnterpriseService) {}

  @Get('leads')
  leads(@Query() q: LeadsQuery) {
    return this.enterprise.leads(q);
  }

  @Patch('leads/:id')
  updateLead(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadDto,
  ) {
    return this.enterprise.updateLead(id, dto);
  }

  @Post('businesses')
  createBusiness(
    @CurrentUser() u: JwtPayload,
    @Body() dto: CreateCustomBusinessDto,
  ) {
    return this.enterprise.createBusiness(u.sub, dto);
  }
}
