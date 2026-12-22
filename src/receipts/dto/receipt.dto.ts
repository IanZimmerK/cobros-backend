import { ReceiptStatus } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { MaxByteLength } from '../../common/max-byte-length';

export class UploadReceiptDto {
  /** Imagen o PDF en base64 (sin el prefijo data:). Hasta 2 MB. */
  @IsString() @MaxByteLength(2_900_000) contentBase64!: string;
  @IsIn(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  mimeType!: string;
  @IsOptional() @IsUUID() customerId?: string;
}

export class ListReceiptsQuery {
  @IsOptional() @IsEnum({ review: 'review' }) queue?: string;
  @IsOptional() @IsEnum(ReceiptStatus) status?: ReceiptStatus;
}

export class ReviewReceiptDto {
  @IsIn(['approve', 'reject']) action!: 'approve' | 'reject';
  @IsOptional() @IsUUID() paymentId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
