import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  configureApp(app);
  return app;
}

/** Configuración compartida por el servidor y las pruebas E2E. */
export function configureApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api');
  app.disable('x-powered-by');
  // Detrás de un balanceador, la IP real del cliente (para los límites de pedidos).
  if (process.env.TRUST_PROXY)
    app.set(
      'trust proxy',
      Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY,
    );
  app.use(helmet());
  // Alcanza para subir imágenes (hasta 2 MB en base64); el resto de los DTOs acota cada campo.
  app.useBodyParser('json', {
    limit: '3mb',
    // El cuerpo crudo se guarda para validar firmas de avisos (WhatsApp).
    verify: (req: { rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
      req.rawBody = buf;
    },
  });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });
  // FRONTEND_URL admite varios orígenes separados por coma (p. ej. dominio propio y preview).
  const origins = (process.env.FRONTEND_URL ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim());
  app.enableCors({ origin: origins });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}

async function bootstrap() {
  const app = await createApp();
  await app.listen(process.env.PORT ?? 4000);
}

if (require.main === module) void bootstrap();
