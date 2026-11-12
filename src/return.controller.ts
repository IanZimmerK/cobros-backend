import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { frontendUrl } from './config/frontend-url';

/** Solo rutas internas del frontend: nunca otro host. */
const SAFE_PATH = /^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/;

/**
 * Retorno desde un proveedor de pagos cuando el frontend no tiene una URL https
 * pública (desarrollo con túnel). Ver providerReturnUrl.
 */
@Controller('return')
export class ReturnController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  redirect(@Query('to') to: string | undefined, @Res() res: Response) {
    if (typeof to !== 'string' || !SAFE_PATH.test(to))
      throw new BadRequestException('Destino inválido');
    return res.redirect(`${frontendUrl(this.config)}${to}`);
  }
}
