import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/customer.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async search(businessId: string, q?: string) {
    const contains = q?.trim();
    const customers = await this.prisma.customer.findMany({
      where: {
        businessId,
        ...(contains && {
          OR: ['firstName', 'lastName', 'email', 'phone'].map((field) => ({
            [field]: { contains, mode: Prisma.QueryMode.insensitive },
          })),
        }),
      },
      include: {
        _count: { select: { bookings: true } },
        bookings: {
          where: { status: BookingStatus.COMPLETED },
          select: { startsAt: true },
          orderBy: { startsAt: 'desc' },
          take: 1,
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 50,
    });
    return customers.map(({ _count, bookings, ...c }) => ({
      ...c,
      bookingsCount: _count.bookings,
      lastVisitAt: bookings[0]?.startsAt ?? null,
    }));
  }

  /** Ficha: datos, historial completo y asistencia. */
  async detail(businessId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, businessId },
      include: {
        bookings: {
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            status: true,
            source: true,
            service: { select: { name: true, priceCents: true } },
            staff: { select: { displayName: true } },
            resource: { select: { name: true } },
          },
          orderBy: { startsAt: 'desc' },
        },
      },
    });
    if (!customer) throw new NotFoundException('Cliente inexistente');

    const count = (status: BookingStatus) =>
      customer.bookings.filter((b) => b.status === status).length;
    const now = new Date();
    return {
      ...customer,
      stats: {
        total: customer.bookings.length,
        completed: count(BookingStatus.COMPLETED),
        noShow: count(BookingStatus.NO_SHOW),
        canceled: count(BookingStatus.CANCELED),
        upcoming: customer.bookings.filter(
          (b) =>
            b.startsAt > now &&
            (b.status === BookingStatus.CONFIRMED ||
              b.status === BookingStatus.PENDING),
        ).length,
      },
    };
  }

  async create(businessId: string, dto: CreateCustomerDto) {
    const email = dto.email?.toLowerCase();
    await this.assertEmailFree(businessId, email);
    return this.prisma.customer.create({ data: { ...dto, email, businessId } });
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
