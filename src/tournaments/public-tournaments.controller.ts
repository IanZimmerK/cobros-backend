import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { PublicTeamDto } from './dto/tournament.dto';
import { TournamentsService } from './tournaments.service';

/** Torneos abiertos en la página pública del negocio (sin autenticación). */
@UseGuards(ThrottlerGuard)
@Controller('public/businesses/:slug/tournaments')
export class PublicTournamentsController {
  constructor(private readonly tournaments: TournamentsService) {}

  @Get()
  list(@Param('slug') slug: string) {
    return this.tournaments.publicList(slug);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(':id/teams')
  register(
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublicTeamDto,
  ) {
    return this.tournaments.publicRegister(slug, id, dto);
  }
}
