import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { isReadOnly } from '../subscriptions/lifecycle';
import { PlanLimitsService } from '../subscriptions/plan-limits.service';
import {
  PaymentRequiredException,
  SubscriptionsService,
} from '../subscriptions/subscriptions.service';
import { AcceptInvitationDto, CreateInvitationDto } from './dto/invitation.dto';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: PlanLimitsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  list(businessId: string) {
    return this.prisma.invitation.findMany({
      where: { businessId, acceptedAt: null },
      select: {
        id: true,
        email: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  listMembers(businessId: string) {
    return this.prisma.membership.findMany({
      where: { businessId },
      select: {
        id: true,
        role: true,
        user: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });
  }

  // TODO(S9 notificaciones): enviar el enlace por email en lugar de devolver el token.
  async create(
    businessId: string,
    invitedById: string,
    dto: CreateInvitationDto,
  ) {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.membership.findFirst({
      where: { businessId, user: { email } },
    });
    if (existing) throw new ConflictException('Ya es miembro de la empresa');
    await this.limits.assertCanCreate(businessId, 'member');

    return this.prisma.invitation.create({
      data: {
        businessId,
        email,
        role: dto.role,
        invitedById,
        token: randomBytes(24).toString('hex'),
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      },
      select: {
        id: true,
        email: true,
        role: true,
        token: true,
        expiresAt: true,
      },
    });
  }

  async accept(dto: AcceptInvitationDto) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { token: dto.token },
    });
    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.expiresAt < new Date()
    ) {
      throw new NotFoundException('Invitación inválida o vencida');
    }
    const { status } = await this.subscriptions.current(invitation.businessId);
    if (isReadOnly(status)) {
      throw new PaymentRequiredException(
        'La empresa que te invitó no tiene una suscripción vigente.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({
        where: { email: invitation.email },
      });
      if (!user) {
        if (!dto.password || !dto.firstName || !dto.lastName) {
          throw new BadRequestException(
            'Completá nombre, apellido y contraseña',
          );
        }
        user = await tx.user.create({
          data: {
            email: invitation.email,
            passwordHash: await bcrypt.hash(dto.password, 10),
            firstName: dto.firstName,
            lastName: dto.lastName,
          },
        });
      }
      await tx.membership.upsert({
        where: {
          userId_businessId: {
            userId: user.id,
            businessId: invitation.businessId,
          },
        },
        update: {},
        create: {
          userId: user.id,
          businessId: invitation.businessId,
          role: invitation.role,
        },
      });
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { acceptedAt: new Date() },
      });
      return { businessId: invitation.businessId, email: user.email };
    });
  }
}
