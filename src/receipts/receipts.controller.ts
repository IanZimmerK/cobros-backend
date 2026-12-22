import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { JwtPayload } from '../auth/jwt-payload';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import {
  ListReceiptsQuery,
  ReviewReceiptDto,
  UploadReceiptDto,
} from './dto/receipt.dto';
import { ReceiptsService } from './receipts.service';

const FRONT_DESK = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.RECEPTIONIST,
];
const customerRef = { select: { id: true, firstName: true, lastName: true } };

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/receipts')
export class ReceiptsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly receipts: ReceiptsService,
  ) {}

  @Get()
  list(@Tenant() t: TenantContext, @Query() q: ListReceiptsQuery) {
    return this.prisma.receipt.findMany({
      where: {
        businessId: t.businessId,
        status:
          q.queue === 'review'
            ? { in: ['NEEDS_REVIEW', 'FAKE', 'REUSED'] }
            : q.status,
      },
      omit: { extraction: true },
      include: {
        customer: customerRef,
        payment: {
          select: {
            id: true,
            amountCents: true,
            receivedAt: true,
            matchStatus: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Subir un comprobante desde el panel (p. ej. uno que llegó por otro medio). */
  @Roles(...FRONT_DESK)
  @Post()
  upload(@Tenant() t: TenantContext, @Body() dto: UploadReceiptDto) {
    return this.receipts.create(t.businessId, {
      source: 'UPLOAD',
      data: Buffer.from(dto.contentBase64, 'base64'),
      mimeType: dto.mimeType,
      customerId: dto.customerId,
    });
  }

  /** La imagen del comprobante: solo para el equipo del negocio. */
  @Get(':id/image')
  async image(
    @Tenant() t: TenantContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const asset = await this.receipts.image(t.businessId, id);
    res.set({
      'Content-Type': asset.mimeType,
      'Cache-Control': 'private, no-store',
    });
    res.send(Buffer.from(asset.data));
  }

  @Roles(...FRONT_DESK)
  @HttpCode(200)
  @Post(':id/review')
  review(
    @Tenant() t: TenantContext,
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewReceiptDto,
  ) {
    return this.receipts.review(
      t.businessId,
      user.sub,
      id,
      dto.action,
      dto.paymentId,
      dto.note,
    );
  }
}
