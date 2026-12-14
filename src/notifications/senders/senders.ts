import { Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
export const WHATSAPP_SENDER = Symbol('WHATSAPP_SENDER');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface WhatsAppMessage {
  /** Número en formato internacional sin "+", p. ej. 5491155550000. */
  to: string;
  /** Plantilla aprobada en WhatsApp Business (los mensajes iniciados por la empresa la requieren). */
  template: string;
  params: string[];
}

export interface EmailSender {
  send(msg: EmailMessage): Promise<{ messageId: string }>;
}

export interface WhatsAppSender {
  send(msg: WhatsAppMessage): Promise<{ messageId: string }>;
}

const mask = (v: string) =>
  v.length <= 4 ? '••••' : `${v.slice(0, 2)}•••${v.slice(-2)}`;

/** Desarrollo: no envía nada; el contenido queda en el historial de notificaciones. */
export class LogEmailSender implements EmailSender {
  private readonly logger = new Logger('Email');
  send(msg: EmailMessage) {
    this.logger.log(`(simulado) a ${mask(msg.to)}: ${msg.subject}`);
    return Promise.resolve({ messageId: `log-${Date.now()}` });
  }
}

export class LogWhatsAppSender implements WhatsAppSender {
  private readonly logger = new Logger('WhatsApp');
  send(msg: WhatsAppMessage) {
    this.logger.log(`(simulado) a ${mask(msg.to)}: plantilla ${msg.template}`);
    return Promise.resolve({ messageId: `log-${Date.now()}` });
  }
}

export class SmtpEmailSender implements EmailSender {
  private readonly transport: Transporter;

  constructor(
    opts: { host: string; port: number; user?: string; pass?: string },
    private readonly from: string,
  ) {
    this.transport = createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.port === 465,
      auth: opts.user ? { user: opts.user, pass: opts.pass } : undefined,
    });
  }

  async send(msg: EmailMessage) {
    const info = (await this.transport.sendMail({
      from: this.from,
      ...msg,
    })) as { messageId: string };
    return { messageId: info.messageId };
  }
}

/**
 * Arma un error legible con el código y el detalle que devuelve Meta, p. ej.
 * "WhatsApp respondió 400 (#132001): Template name does not exist…".
 */
export async function metaError(res: Response) {
  const body = (await res.json().catch(() => null)) as {
    error?: {
      code?: number;
      message?: string;
      error_data?: { details?: string };
    };
  } | null;
  const e = body?.error;
  if (!e) return `WhatsApp respondió ${res.status}`;
  const detail = e.error_data?.details ?? e.message ?? '';
  return `WhatsApp respondió ${res.status}${e.code ? ` (#${e.code})` : ''}: ${detail}`.slice(
    0,
    300,
  );
}

/**
 * WhatsApp Business Platform (Cloud API). Validar en la cuenta de Meta la
 * plantilla aprobada, el idioma y los parámetros antes de producción.
 */
export class CloudApiWhatsAppSender implements WhatsAppSender {
  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
    private readonly language: string,
  ) {}

  async send(msg: WhatsAppMessage) {
    const res = await fetch(
      `https://graph.facebook.com/v23.0/${this.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: msg.to,
          type: 'template',
          template: {
            name: msg.template,
            language: { code: this.language },
            components: [
              {
                type: 'body',
                parameters: msg.params.map((text) => ({ type: 'text', text })),
              },
            ],
          },
        }),
      },
    );
    if (!res.ok) throw new Error(await metaError(res));
    const body = (await res.json()) as { messages?: { id: string }[] };
    return { messageId: body.messages?.[0]?.id ?? 'sin-id' };
  }
}
