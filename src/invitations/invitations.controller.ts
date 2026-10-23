import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { MemberRole } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { AcceptInvitationDto, CreateInvitationDto } from './dto/invitation.dto';
import { InvitationsService } from './invitations.service';

@Controller()
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Get('businesses/:businessId/members')
  members(@Tenant() t: TenantContext) {
    return this.invitations.listMembers(t.businessId);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Get('businesses/:businessId/invitations')
  list(@Tenant() t: TenantContext) {
    return this.invitations.list(t.businessId);
  }

  @UseGuards(JwtAuthGuard, TenantGuard)
  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Post('businesses/:businessId/invitations')
  create(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateInvitationDto,
  ) {
    return this.invitations.create(t.businessId, user.sub, dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invitations/accept')
  accept(@Body() dto: AcceptInvitationDto) {
    return this.invitations.accept(dto);
  }
}
