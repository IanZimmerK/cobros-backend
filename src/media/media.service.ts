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
    if (!data.length || data.toString('base64') !== match[2]) {
      throw new BadRequestException('El contenido base64 no es válido');
    }
    if (data.length > MAX_BYTES) {
      throw new BadRequestException('La imagen no puede pesar más de 2 MB');
    }
    const signatures: Record<string, boolean> = {
      'image/jpeg':
        data.length >= 4 &&
        data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) &&
        data.subarray(-2).equals(Buffer.from([0xff, 0xd9])),
      'image/png':
        data.length >= 24 &&
        data
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
        data.toString('ascii', 12, 16) === 'IHDR',
      'image/webp':
        data.length >= 16 &&
        data.toString('ascii', 0, 4) === 'RIFF' &&
        data.toString('ascii', 8, 12) === 'WEBP' &&
        data.readUInt32LE(4) === data.length - 8,
    };
    if (!signatures[match[1]]) {
      throw new BadRequestException(
        'El contenido no coincide con el formato de imagen',
      );
    }
    const asset = await this.prisma.mediaAsset.create({
      data: { businessId, mimeType: match[1], size: data.length, data },
      select: { id: true },
    });
    return { id: asset.id, url: this.url(asset.id) };
  }

  /** Imagen pública (logo, banner). Los comprobantes son privados y no se sirven acá. */
  async get(id: string) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset || asset.private)
      throw new NotFoundException('Imagen inexistente');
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
