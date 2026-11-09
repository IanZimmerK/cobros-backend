import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isReadOnly } from '../subscriptions/lifecycle';
import {
  CreateTeamDto,
  CreateTournamentDto,
  PublicTeamDto,
  UpdateTeamDto,
  UpdateTournamentDto,
} from './dto/tournament.dto';

const teamsInclude = {
  teams: {
    orderBy: { createdAt: 'asc' },
    include: {
      players: { orderBy: [{ substitute: 'asc' }, { fullName: 'asc' }] },
    },
  },
} satisfies Prisma.TournamentInclude;

const dates = (dto: Partial<CreateTournamentDto>) => ({
  ...(dto.startsOn !== undefined && {
    startsOn: dto.startsOn ? new Date(dto.startsOn) : null,
  }),
  ...(dto.endsOn !== undefined && {
    endsOn: dto.endsOn ? new Date(dto.endsOn) : null,
  }),
  ...(dto.registrationClosesOn !== undefined && {
    registrationClosesOn: dto.registrationClosesOn
      ? new Date(dto.registrationClosesOn)
      : null,
  }),
});

const DAY = 24 * 60 * 60 * 1000;

/** La fecha de cierre es un día completo: se puede anotar hasta el final de ese día. */
export const registrationOpen = (
  t: { status: string; registrationClosesOn: Date | null },
  now = new Date(),
) =>
  t.status === 'REGISTRATION' &&
  (!t.registrationClosesOn ||
    now.getTime() < t.registrationClosesOn.getTime() + DAY);

const publicFields = {
  id: true,
  name: true,
  sport: true,
  category: true,
  format: true,
  playersPerTeam: true,
  maxSubstitutes: true,
  feeMode: true,
  feeCents: true,
  maxTeams: true,
  startsOn: true,
  endsOn: true,
  registrationClosesOn: true,
  rules: true,
  prizes: true,
  status: true,
  _count: { select: { teams: true } },
} satisfies Prisma.TournamentSelect;

const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class TournamentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(businessId: string) {
    const rows = await this.prisma.tournament.findMany({
      where: { businessId },
      orderBy: { createdAt: 'desc' },
      include: {
        teams: {
          select: { paid: true, _count: { select: { players: true } } },
        },
      },
    });
    return rows.map(({ teams, ...t }) => ({
      ...t,
      teamsCount: teams.length,
      paidTeams: teams.filter((x) => x.paid).length,
      playersCount: teams.reduce((n, x) => n + x._count.players, 0),
    }));
  }

  async get(businessId: string, id: string) {
    const t = await this.prisma.tournament.findFirst({
      where: { id, businessId },
      include: teamsInclude,
    });
    if (!t) throw new NotFoundException('Torneo inexistente');
    return t;
  }

  create(businessId: string, dto: CreateTournamentDto) {
    const { prizes, ...rest } = dto;
    return this.prisma.tournament.create({
      data: { ...rest, ...dates(dto), prizes: json(prizes ?? []), businessId },
      include: teamsInclude,
    });
  }

  async update(businessId: string, id: string, dto: UpdateTournamentDto) {
    await this.get(businessId, id);
    const { prizes, ...rest } = dto;
    return this.prisma.tournament.update({
      where: { id },
      data: { ...rest, ...dates(dto), ...(prizes && { prizes: json(prizes) }) },
      include: teamsInclude,
    });
  }

  async remove(businessId: string, id: string) {
    await this.get(businessId, id);
    await this.prisma.tournament.delete({ where: { id } });
    return { ok: true };
  }

  async addTeam(businessId: string, id: string, dto: CreateTeamDto) {
    const t = await this.get(businessId, id);
    if (t.maxTeams && t.teams.length >= t.maxTeams) {
      throw new BadRequestException(
        `El torneo ya tiene el cupo completo (${t.maxTeams} equipos).`,
      );
    }
    this.checkPlayers(t, dto.players);
    const { players, ...team } = dto;
    await this.prisma.tournamentTeam.create({
      data: { ...team, tournamentId: id, players: { create: players } },
    });
    return this.get(businessId, id);
  }

  async updateTeam(
    businessId: string,
    id: string,
    teamId: string,
    dto: UpdateTeamDto,
  ) {
    const t = await this.get(businessId, id);
    if (!t.teams.some((x) => x.id === teamId)) {
      throw new NotFoundException('Equipo inexistente');
    }
    const { players, ...team } = dto;
    if (players) this.checkPlayers(t, players);
    await this.prisma.tournamentTeam.update({
      where: { id: teamId },
      data: {
        ...team,
        ...(players && { players: { deleteMany: {}, create: players } }),
      },
    });
    return this.get(businessId, id);
  }

  async removeTeam(businessId: string, id: string, teamId: string) {
    const t = await this.get(businessId, id);
    if (!t.teams.some((x) => x.id === teamId)) {
      throw new NotFoundException('Equipo inexistente');
    }
    await this.prisma.tournamentTeam.delete({ where: { id: teamId } });
    return this.get(businessId, id);
  }

  /** Torneos con inscripción abierta que se muestran en la página pública del negocio. */
  async publicList(slug: string) {
    const business = await this.publicBusiness(slug);
    if (!business) return [];
    const rows = await this.prisma.tournament.findMany({
      where: {
        businessId: business.id,
        publicSignup: true,
        status: 'REGISTRATION',
      },
      orderBy: [{ startsOn: 'asc' }, { createdAt: 'desc' }],
      select: publicFields,
    });
    return rows
      .filter((t) => registrationOpen(t))
      .map(({ _count, ...t }) => ({
        ...t,
        teamsCount: _count.teams,
        spotsLeft: t.maxTeams ? Math.max(0, t.maxTeams - _count.teams) : null,
      }));
  }

  /** Un equipo se anota solo desde la página pública; queda pendiente de pago. */
  async publicRegister(slug: string, id: string, dto: PublicTeamDto) {
    const business = await this.publicBusiness(slug);
    const t = business
      ? await this.prisma.tournament.findFirst({
          where: { id, businessId: business.id, publicSignup: true },
          include: { _count: { select: { teams: true } } },
        })
      : null;
    if (!t) throw new NotFoundException('Torneo inexistente');
    if (!registrationOpen(t)) {
      throw new BadRequestException(
        'La inscripción a este torneo está cerrada.',
      );
    }
    if (t.maxTeams && t._count.teams >= t.maxTeams) {
      throw new BadRequestException('El torneo ya tiene el cupo completo.');
    }
    this.checkPlayers(t, dto.players);
    if (dto.players.filter((p) => !p.substitute).length < t.playersPerTeam) {
      throw new BadRequestException(
        `Cargá los ${t.playersPerTeam} jugadores titulares con nombre y DNI.`,
      );
    }
    const { players, ...team } = dto;
    await this.prisma.tournamentTeam.create({
      data: {
        ...team,
        tournamentId: id,
        paid: false,
        players: { create: players },
      },
    });
    return { ok: true, tournament: t.name, team: dto.name };
  }

  /** El negocio existe y su suscripción no está suspendida ni cancelada. */
  private async publicBusiness(slug: string) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: { id: true, subscription: { select: { status: true } } },
    });
    if (!business?.subscription || isReadOnly(business.subscription.status))
      return null;
    return business;
  }

  /** Titulares y suplentes dentro de lo que permite el torneo. */
  private checkPlayers(
    t: { playersPerTeam: number; maxSubstitutes: number },
    players: { substitute?: boolean }[],
  ) {
    const starters = players.filter((p) => !p.substitute).length;
    const subs = players.length - starters;
    if (starters > t.playersPerTeam) {
      throw new BadRequestException(
        `Cada equipo tiene ${t.playersPerTeam} titulares como máximo.`,
      );
    }
    if (subs > t.maxSubstitutes) {
      throw new BadRequestException(
        t.maxSubstitutes
          ? `Se permiten hasta ${t.maxSubstitutes} suplentes.`
          : 'Este torneo no admite suplentes.',
      );
    }
  }
}
