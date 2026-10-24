import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MemberRole, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { RESERVED_SLUGS, slugify } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCustomBusinessDto,
  CreateLeadDto,
  LeadsQuery,
  UpdateLeadDto,
} from './dto/enterprise.dto';

const DAY = 86_400_000;
// El dueño tiene más tiempo que una invitación común para activar su cuenta.
const OWNER_INVITATION_TTL_MS = 30 * DAY;

/** Plan Enterprise: pedidos de contacto y alta de empresas a medida. */
@Injectable()
export class EnterpriseService {
  constructor(private readonly prisma: PrismaService) {}

  createLead(dto: CreateLeadDto) {
    return this.prisma.salesLead
      .create({ data: { ...dto, email: dto.email.toLowerCase() } })
      .then(() => ({ ok: true }));
  }

  leads(q: LeadsQuery) {
    return this.prisma.salesLead.findMany({
      where: q.status ? { status: q.status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async updateLead(id: string, dto: UpdateLeadDto) {
    await this.findLead(id);
    return this.prisma.salesLead.update({ where: { id }, data: dto });
  }

  /**
   * Crea la empresa con su propio plan (oculto, solo para ella), sucursales y
   * suscripción. Si el dueño ya tiene cuenta queda como propietario; si no, se
   * genera una invitación de propietario para que active su acceso.
   */
  async createBusiness(adminId: string, dto: CreateCustomBusinessDto) {
    const plan = dto.plan;
    if (plan.monthlyPriceCents > 0 && plan.yearlyPriceCents <= 0) {
      throw new BadRequestException('Falta el precio anual');
    }
    const branches = (dto.branches ?? []).map((b) => b.trim()).filter(Boolean);
    if (branches.length > plan.maxBranches) {
      throw new BadRequestException(
        'Hay más sucursales que las que permite el plan',
      );
    }
    if (dto.leadId) await this.findLead(dto.leadId);

    const email = dto.ownerEmail.toLowerCase();
    const owner = await this.prisma.user.findUnique({ where: { email } });
    const slug = await this.uniqueSlug(dto.businessName);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const customPlan = await tx.subscriptionPlan.create({
        data: {
          code: `custom-${slug}`,
          name: `Enterprise · ${dto.businessName}`.slice(0, 60),
          tier: 4,
          ...plan,
          trialDays: dto.trialDays ?? 0,
          active: false,
          isCustom: true,
        },
      });
      const business = await tx.business.create({
        data: {
          name: dto.businessName,
          slug,
          category: dto.category,
          ...(dto.timezone && { timezone: dto.timezone }),
          branches: {
            create: (branches.length ? branches : ['Sucursal principal']).map(
              (name) => ({ name }),
            ),
          },
          ...(owner && {
            members: { create: { userId: owner.id, role: MemberRole.OWNER } },
          }),
          subscription: {
            create: dto.trialDays
              ? {
                  planId: customPlan.id,
                  status: 'trialing',
                  trialEndsAt: new Date(now.getTime() + dto.trialDays * DAY),
                }
              : {
                  planId: customPlan.id,
                  status: 'active',
                  currentPeriodStart: now,
                  currentPeriodEnd: addMonths(now, dto.months ?? 1),
                },
          },
        },
      });
      const invitation = owner
        ? null
        : await tx.invitation.create({
            data: {
              businessId: business.id,
              email,
              role: MemberRole.OWNER,
              invitedById: adminId,
              token: randomBytes(24).toString('hex'),
              expiresAt: new Date(now.getTime() + OWNER_INVITATION_TTL_MS),
            },
          });
      if (dto.leadId) {
        await tx.salesLead.update({
          where: { id: dto.leadId },
          data: { status: 'WON', businessId: business.id },
        });
      }
      await tx.auditLog.create({
        data: {
          businessId: business.id,
          userId: adminId,
          action: 'business.created_custom',
          entity: 'business',
          entityId: business.id,
          metadata: {
            reason: dto.reason,
            plan: customPlan.code,
            owner: email,
            ownerExisting: !!owner,
          } as Prisma.InputJsonObject,
        },
      });
      return { business, invitation };
    });

    return {
      businessId: result.business.id,
      slug: result.business.slug,
      ownerExisting: !!owner,
      invitationToken: result.invitation?.token ?? null,
    };
  }

  private async findLead(id: string) {
    const lead = await this.prisma.salesLead.findUnique({ where: { id } });
    if (!lead) throw new NotFoundException('Solicitud inexistente');
    return lead;
  }

  private async uniqueSlug(name: string) {
    const base = slugify(name) || 'negocio';
    let slug = RESERVED_SLUGS.has(base) ? `${base}-2` : base;
    for (let i = 2; ; i++) {
      const taken =
        (await this.prisma.business.findUnique({ where: { slug } })) ||
        (await this.prisma.subscriptionPlan.findUnique({
          where: { code: `custom-${slug}` },
        }));
      if (!taken) return slug;
      slug = `${base}-${i}`;
    }
  }
}

function addMonths(date: Date, months: number) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}
