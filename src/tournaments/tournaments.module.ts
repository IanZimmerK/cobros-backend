import { Module } from '@nestjs/common';
import { PublicTournamentsController } from './public-tournaments.controller';
import { TournamentsController } from './tournaments.controller';
import { TournamentsService } from './tournaments.service';

@Module({
  controllers: [TournamentsController, PublicTournamentsController],
  providers: [TournamentsService],
})
export class TournamentsModule {}
