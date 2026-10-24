import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { MemberRole } from '@prisma/client';
import { IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../tenancy/roles.decorator';
import { Tenant, type TenantContext } from '../tenancy/tenant.decorator';
import { TenantGuard } from '../tenancy/tenant.guard';
import { MediaService } from './media.service';

class UploadMediaDto {
  /** data:image/...;base64,... (el panel la achica antes de subirla). */
  @IsString() @MaxLength(3_000_000) dataUrl!: string;
}

@UseGuards(JwtAuthGuard, TenantGuard)
@Controller('businesses/:businessId/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Roles(MemberRole.OWNER, MemberRole.ADMIN)
  @Post()
  upload(@Tenant() t: TenantContext, @Body() dto: UploadMediaDto) {
    return this.media.upload(t.businessId, dto.dataUrl);
  }
}

@Controller('public/media')
export class PublicMediaController {
  constructor(private readonly media: MediaService) {}

  @Get(':id')
  async serve(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const asset = await this.media.get(id);
    res.set({
      'Content-Type': asset.mimeType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      // La página de reservas vive en otro origen que la API.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.send(Buffer.from(asset.data));
  }
}
