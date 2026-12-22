import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { frontendUrl } from '../config/frontend-url';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Estado de cuenta público (RF-29): un link secreto por cliente donde ve sus
 * deudas abiertas, cuánto transferir por cada una y a qué alias. No muestra
 * datos de otros clientes ni del negocio más allá de su nombre y alias.
 */
@Injectable()
export class StatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Devuelve el link (lo crea si no existe; `renew` lo cambia e invalida el anterior). */
  async link(businessId: string, customerId: string, renew = false) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, businessId },
    });
    if (!customer) throw new NotFoundException('Cliente inexistente');
    let token = customer.statementToken;
    if (!token || renew) {
      token = randomBytes(18).toString('base64url');
      await this.prisma.customer.update({
        where: { id: customerId },
        data: { statementToken: token },
      });
    }
    return { url: `${frontendUrl(this.config)}/estado/${token}`, token };
  }

  async publicView(token: string) {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) throw new NotFoundException();
    const customer = await this.prisma.customer.findUnique({
      where: { statementToken: token },
      include: {
        business: {
          select: {
            name: true,
            logoUrl: true,
            brandColor: true,
            transferAlias: true,
            timezone: true,
          },
        },
        debts: {
          where: { status: { in: ['OPEN', 'PARTIAL'] } },
          orderBy: { dueDate: 'asc' },
          select: {
            concept: true,
            externalRef: true,
            issuedAt: true,
            dueDate: true,
            expectedCents: true,
            paidCents: true,
            status: true,
          },
        },
      },
    });
    if (!customer) throw new NotFoundException();
    const debts = customer.debts.map((d) => ({
      ...d,
      balanceCents: d.expectedCents - d.paidCents,
    }));
    return {
      business: customer.business,
      customer: { name: customer.firstName },
      debts,
      totalCents: debts.reduce((a, d) => a + d.balanceCents, 0),
    };
  }
}
