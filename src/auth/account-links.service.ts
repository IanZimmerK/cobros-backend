import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import {
  EMAIL_SENDER,
  type EmailSender,
} from '../notifications/senders/senders';

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
type Purpose = 'verify' | 'reset';

@Injectable()
export class AccountLinksService {
  private readonly logger = new Logger(AccountLinksService.name);
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
    @Inject(EMAIL_SENDER) private readonly mail: EmailSender,
  ) {}

  request(purpose: Purpose, identity: string) {
    if (
      this.config.get('EMAIL_PROVIDER') !== 'smtp' &&
      this.config.get('NODE_ENV') !== 'test'
    )
      throw new ServiceUnavailableException(
        'El envío de correos todavía no está habilitado.',
      );
    // La respuesta de recuperación es independiente de la existencia de la cuenta y del tiempo de SMTP.
    void this.issue(purpose, identity).catch(() =>
      this.logger.error('Falló el envío de un enlace de cuenta'),
    );
    return { accepted: true };
  }

  async issue(purpose: Purpose, identity: string) {
    const user = await this.db.user.findUnique({
      where:
        purpose === 'reset'
          ? { email: identity.trim().toLowerCase() }
          : { id: identity },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user || (purpose === 'verify' && user.emailVerifiedAt)) return;
    const token = randomBytes(32).toString('hex');
    const reset = purpose === 'reset';
    const minutes = reset ? 30 : 1440;
    const data = {
      userId: user.id,
      email: user.email,
      digest: digest(token),
      purpose,
      expiresAt: new Date(Date.now() + minutes * 60000),
    };
    const created = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
      const where = { userId_purpose: { userId: user.id, purpose } };
      const previous = await tx.accountLink.findUnique({ where });
      if (previous && previous.issuedAt.getTime() > Date.now() - 60000)
        return false;
      await tx.accountLink.upsert({
        where,
        create: data,
        update: { ...data, issuedAt: new Date() },
      });
      return true;
    });
    if (!created) return;
    const origin = this.config
      .getOrThrow<string>('FRONTEND_URL')
      .split(',')[0]
      .trim();
    const link = new URL('/cuenta', origin);
    link.hash = purpose + '=' + token;
    const subject = reset ? 'Restablecé tu contraseña' : 'Confirmá tu email';
    try {
      await this.mail.send({
        to: user.email,
        subject: 'Saldix · ' + subject,
        text:
          subject +
          ' en Saldix con este enlace de un solo uso. Vence en ' +
          (reset ? '30 minutos' : '24 horas') +
          '.\n\n' +
          link.href +
          '\n\nSi no lo solicitaste, ignorá este correo.',
      });
    } catch (e) {
      await this.db.accountLink.deleteMany({ where: { digest: data.digest } });
      throw e;
    }
  }

  async consume(token: string, purpose: Purpose, password?: string) {
    const invalid = () =>
      new BadRequestException(
        'El enlace venció o ya se usó. Solicitá uno nuevo.',
      );
    const where = {
      digest: digest(token),
      purpose,
      expiresAt: { gt: new Date() },
    };
    const link = await this.db.accountLink.findFirst({ where });
    if (!link) throw invalid();
    const hash = purpose === 'reset' ? await bcrypt.hash(password!, 12) : null;
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${link.userId} FOR UPDATE`;
      const deleted = await tx.accountLink.deleteMany({
        where: { ...where, expiresAt: { gt: new Date() } },
      });
      if (!deleted.count) throw invalid();
      const user = await tx.user.updateMany({
        where: { id: link.userId, email: link.email },
        data: hash
          ? {
              passwordHash: hash,
              sessionVersion: { increment: 1 },
              emailVerifiedAt: new Date(),
            }
          : { emailVerifiedAt: new Date() },
      });
      if (!user.count) throw invalid();
      if (hash)
        await tx.accountLink.deleteMany({ where: { userId: link.userId } });
    });
    return { ok: true };
  }
}
