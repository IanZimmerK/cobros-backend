import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/customer.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async search(businessId: string, q?: string) {
    const contains = q?.trim();
    return this.prisma.customer.findMany({
      where: {
        businessId,
        ...(contains && {
          OR: ['firstName', 'lastName', 'email', 'phone', 'taxId'].map(
            (field) => ({
              [field]: { contains, mode: Prisma.QueryMode.insensitive },
            }),
          ),
        }),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 50,
    });
  }

  /** Ficha del cliente. Las deudas y pagos se suman con el módulo de cobranza. */
  async detail(businessId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, businessId },
    });
    if (!customer) throw new NotFoundException('Cliente inexistente');
    return customer;
  }

  async create(businessId: string, dto: CreateCustomerDto) {
    const email = dto.email?.toLowerCase();
    await this.assertEmailFree(businessId, email);
    return this.prisma.customer.create({
      data: { ...dto, lastName: dto.lastName ?? '', email, businessId },
    });
  }

  async update(businessId: string, id: string, dto: UpdateCustomerDto) {
    const found = await this.prisma.customer.count({
      where: { id, businessId },
    });
    if (!found) throw new NotFoundException('Cliente inexistente');
    const email = dto.email?.toLowerCase();
    await this.assertEmailFree(businessId, email, id);
    return this.prisma.customer.update({
      where: { id },
      data: { ...dto, ...(email && { email }) },
    });
  }

  private async assertEmailFree(
    businessId: string,
    email: string | undefined,
    exceptId?: string,
  ) {
    if (!email) return;
    const existing = await this.prisma.customer.findUnique({
      where: { businessId_email: { businessId, email } },
    });
    if (existing && existing.id !== exceptId) {
      throw new ConflictException('Ya existe un cliente con ese email');
    }
  }
}
