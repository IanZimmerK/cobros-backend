import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MemberRole, User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { RESERVED_SLUGS, slugify } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtPayload } from './jwt-payload';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Hash bcrypt de una contraseña aleatoria descartada (para igualar tiempos). */
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), 10);

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  // Alta: usuario → empresa (tenant) → plan → período de prueba.
  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) {
      throw new ConflictException('El email ya está registrado');
    }
    const plan = await this.subscriptions.resolvePlan(
      dto.planCode ?? 'starter',
      dto.selection,
    );
    const slug = await this.uniqueSlug(dto.businessName);
    const passwordHash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
        },
      });
      await tx.business.create({
        data: {
          name: dto.businessName,
          slug,
          category: dto.category,
          categoryConfirmedAt: dto.category ? new Date() : undefined,
          phone: dto.phone?.trim() || null,
          address: dto.address?.trim() || null,
          transferAlias: dto.transferAlias || null,
          ...(dto.selection && {
            remindersEnabled:
              dto.selection.modules.includes('whatsapp') &&
              !!dto.reminderSchedule,
            reminderOffsets:
              dto.reminderSchedule === 'due'
                ? [0]
                : dto.reminderSchedule === 'before'
                  ? [-3, 0]
                  : [-3, 0, 3, 7],
          }),
          members: { create: { userId: user.id, role: MemberRole.OWNER } },
          subscription: {
            create: {
              planId: plan.id,
              status: 'trialing',
              trialEndsAt: new Date(Date.now() + plan.trialDays * DAY_MS),
            },
          },
        },
      });
      return user;
    });
    return this.session(user);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    // Se compara siempre (con un hash señuelo si no existe el usuario) para que
    // el tiempo de respuesta no revele qué emails tienen cuenta.
    const valid = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? DUMMY_HASH,
    );
    if (!user || !valid) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    return this.session(user);
  }

  async me(userId: string) {
    // Aplica vencimientos pendientes para que el panel muestre el estado real.
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      select: { businessId: true },
    });
    await Promise.all(
      memberships.map((m) => this.subscriptions.current(m.businessId)),
    );
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          include: {
            business: {
              include: { subscription: { include: { plan: true } } },
            },
          },
        },
      },
    });
    return this.publicUser(user);
  }

  private async uniqueSlug(name: string) {
    const base = slugify(name) || 'negocio';
    let slug = RESERVED_SLUGS.has(base) ? `${base}-2` : base;
    for (
      let i = RESERVED_SLUGS.has(base) ? 3 : 2;
      await this.prisma.business.findUnique({ where: { slug } });
      i++
    ) {
      slug = `${base}-${i}`;
    }
    return slug;
  }

  private async session(user: User) {
    const payload: JwtPayload = {
      sub: user.id,
      version: user.sessionVersion,
      email: user.email,
      platformRole: user.platformRole,
    };
    return {
      accessToken: await this.jwt.signAsync(payload),
      user: await this.me(user.id),
    };
  }

  private publicUser<T extends User>(user: T) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { passwordHash, sessionVersion, ...rest } = user;
    return rest;
  }
}
