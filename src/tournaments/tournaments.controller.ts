import {
  Body,
  Controller,
  Delete,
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
import {
  CreateTeamDto,
  CreateTournamentDto,
  UpdateTeamDto,
  UpdateTournamentDto,
} from './dto/tournament.dto';
import { TournamentsService } from './tournaments.service';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/tournaments')
export class TournamentsController {
  constructor(private readonly tournaments: TournamentsService) {}

  @Get()
  list(@Tenant() t: TenantContext) {
    return this.tournaments.list(t.businessId);
  }

  @Roles(...FRONT_DESK)
  @Post()
  create(@Tenant() t: TenantContext, @Body() dto: CreateTournamentDto) {
    return this.tournaments.create(t.businessId, dto);
  }

  @Get(':id')
  get(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tournaments.get(t.businessId, id);
  }

  @Roles(...FRONT_DESK)
  @Patch(':id')
  update(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTournamentDto,
  ) {
    return this.tournaments.update(t.businessId, id, dto);
  }

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Delete(':id')
  remove(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tournaments.remove(t.businessId, id);
  }

  @Roles(...FRONT_DESK)
  @Post(':id/teams')
  addTeam(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTeamDto,
  ) {
    return this.tournaments.addTeam(t.businessId, id, dto);
  }

  @Roles(...FRONT_DESK)
  @Patch(':id/teams/:teamId')
  updateTeam(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.tournaments.updateTeam(t.businessId, id, teamId, dto);
  }

  @Roles(...FRONT_DESK)
  @Delete(':id/teams/:teamId')
  removeTeam(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
  ) {
    return this.tournaments.removeTeam(t.businessId, id, teamId);
  }
}
