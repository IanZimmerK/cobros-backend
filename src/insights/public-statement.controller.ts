import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { StatementService } from './statement.service';

/** Estado de cuenta que ve el cliente con su link (sin sesión). */
@UseGuards(ThrottlerGuard)
@Controller('public/statements')
export class PublicStatementController {
  constructor(private readonly statements: StatementService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':token')
  view(@Param('token') token: string) {
    return this.statements.publicView(token);
  }
}
