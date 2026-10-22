import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto } from './dto/customer.dto';

// Fichas completas e historial llegan en el Sprint 5; acá lo mínimo para reservar.
@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  search(businessId: string, q?: string) {
    const contains = q?.trim();
    return this.prisma.customer.findMany({
      where: {
        businessId,
        ...(contains && {
          OR: ['firstName', 'lastName', 'email', 'phone'].map((field) => ({
            [field]: { contains, mode: Prisma.QueryMode.insensitive },
          })),
        }),
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 50,
    });
  }

  async create(businessId: string, dto: CreateCustomerDto) {
    const email = dto.email?.toLowerCase();
    if (
      email &&
      (await this.prisma.customer.findUnique({
        where: { businessId_email: { businessId, email } },
      }))
    ) {
      throw new ConflictException('Ya existe un cliente con ese email');
    }
    return this.prisma.customer.create({ data: { ...dto, email, businessId } });
  }
}
