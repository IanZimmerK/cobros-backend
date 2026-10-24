import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

const MAX_BYTES = 2 * 1024 * 1024;
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Imágenes de los negocios (logo, banner y catálogo) guardadas en la base. */
@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async upload(businessId: string, dataUrl: string) {
    const match = /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match || !MIME_TYPES.includes(match[1])) {
      throw new BadRequestException('La imagen tiene que ser JPG, PNG o WebP');
    }
    const data = Buffer.from(match[2], 'base64');
    if (data.length > MAX_BYTES) {
      throw new BadRequestException('La imagen no puede pesar más de 2 MB');
    }
    const asset = await this.prisma.mediaAsset.create({
      data: { businessId, mimeType: match[1], size: data.length, data },
      select: { id: true },
    });
    return { id: asset.id, url: this.url(asset.id) };
  }

  async get(id: string) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException('Imagen inexistente');
    return asset;
  }

  url(id: string) {
    const api = this.config.get<string>(
      'API_PUBLIC_URL',
      'http://localhost:4000/api',
    );
    return `${api}/public/media/${id}`;
  }
}
