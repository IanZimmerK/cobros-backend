import { BadRequestException } from '@nestjs/common';

/** Los importes persistidos usan integer de PostgreSQL, no bigint. */
export function assertMoneyRange(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) {
    throw new BadRequestException('El importe está fuera del rango permitido');
  }
}
