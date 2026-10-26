import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBranchDto,
  CreateResourceDto,
  CreateServiceDto,
  CreateStaffDto,
  UpdateBranchDto,
  UpdateResourceDto,
  UpdateServiceDto,
  UpdateStaffDto,
} from './dto/catalog.dto';
import { PlanLimitsService } from '../subscriptions/plan-limits.service';

/** Todas las consultas filtran por businessId: nunca se accede a otro tenant. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: PlanLimitsService,
  ) {}

  listBranches(businessId: string) {
    return this.prisma.branch.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createBranch(businessId: string, dto: CreateBranchDto) {
    await this.limits.assertCanCreate(businessId, 'branch');
    return this.prisma.branch.create({ data: { ...dto, businessId } });
  }

  async updateBranch(businessId: string, id: string, dto: UpdateBranchDto) {
    await this.owned('branch', businessId, id);
    return this.prisma.branch.update({ where: { id }, data: dto });
  }

  listServices(businessId: string) {
    return this.prisma.service.findMany({
      where: { businessId },
      include: { staff: { select: { id: true, displayName: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async createService(
    businessId: string,
    { staffIds, ...dto }: CreateServiceDto,
  ) {
    this.assertDeposit(dto.priceCents, dto.depositCents ?? 0);
    await this.assertStaffOwned(businessId, staffIds);
    return this.prisma.service.create({
      data: {
        ...dto,
        businessId,
        staff: { connect: staffIds?.map((id) => ({ id })) },
      },
    });
  }

  async updateService(
    businessId: string,
    id: string,
    { staffIds, ...dto }: UpdateServiceDto,
  ) {
    const current = await this.prisma.service.findFirst({
      where: { id, businessId },
    });
    if (!current) throw new NotFoundException('Servicio inexistente');
    this.assertDeposit(
      dto.priceCents ?? current.priceCents,
      dto.depositCents ?? current.depositCents,
    );
    await this.assertStaffOwned(businessId, staffIds);
    return this.prisma.service.update({
      where: { id },
      data: {
        ...dto,
        staff: staffIds && { set: staffIds.map((sid) => ({ id: sid })) },
      },
    });
  }

  listStaff(businessId: string) {
    return this.prisma.staff.findMany({
      where: { businessId },
      orderBy: { displayName: 'asc' },
    });
  }

  async createStaff(businessId: string, dto: CreateStaffDto) {
    await this.limits.assertCanCreate(businessId, 'staff');
    if (dto.branchId) await this.owned('branch', businessId, dto.branchId);
    return this.prisma.staff.create({ data: { ...dto, businessId } });
  }

  async updateStaff(businessId: string, id: string, dto: UpdateStaffDto) {
    await this.owned('staff', businessId, id);
    if (dto.branchId) await this.owned('branch', businessId, dto.branchId);
    return this.prisma.staff.update({ where: { id }, data: dto });
  }

  listResources(businessId: string) {
    return this.prisma.resource.findMany({
      where: { businessId },
      orderBy: { name: 'asc' },
    });
  }

  async createResource(businessId: string, dto: CreateResourceDto) {
    await this.limits.assertCanCreate(businessId, 'resource');
    if (dto.branchId) await this.owned('branch', businessId, dto.branchId);
    return this.prisma.resource.create({ data: { ...dto, businessId } });
  }

  async updateResource(businessId: string, id: string, dto: UpdateResourceDto) {
    await this.owned('resource', businessId, id);
    if (dto.branchId) await this.owned('branch', businessId, dto.branchId);
    return this.prisma.resource.update({ where: { id }, data: dto });
  }

  private assertDeposit(priceCents: number, depositCents: number) {
    if (depositCents > priceCents) {
      throw new BadRequestException(
        'La seña no puede superar el precio del servicio',
      );
    }
  }

  private async owned(
    model: 'branch' | 'service' | 'staff' | 'resource',
    businessId: string,
    id: string,
  ) {
    const where = { id, businessId };
    const finders = {
      branch: () => this.prisma.branch.count({ where }),
      service: () => this.prisma.service.count({ where }),
      staff: () => this.prisma.staff.count({ where }),
      resource: () => this.prisma.resource.count({ where }),
    };
    const found = await finders[model]();
    if (!found) throw new NotFoundException();
  }

  private async assertStaffOwned(businessId: string, staffIds?: string[]) {
    if (!staffIds?.length) return;
    const count = await this.prisma.staff.count({
      where: { businessId, id: { in: staffIds } },
    });
    if (count !== staffIds.length)
      throw new NotFoundException('Profesional inexistente');
  }
}
