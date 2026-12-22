import { createHmac, timingSafeEqual } from 'crypto';

export const WHATSAPP_MEDIA = Symbol('WHATSAPP_MEDIA');

/** Descarga de archivos que mandan los clientes por WhatsApp. */
export interface WhatsAppMedia {
  download(mediaId: string): Promise<{ data: Buffer; mimeType: string }>;
}

/** Cloud API: primero se pide la URL del archivo y después se baja con el token. */
export class CloudApiWhatsAppMedia implements WhatsAppMedia {
  constructor(private readonly token: string) {}

  async download(mediaId: string) {
    const auth = { Authorization: `Bearer ${this.token}` };
    const meta = await fetch(
      `https://graph.facebook.com/v25.0/${encodeURIComponent(mediaId)}`,
      { headers: auth },
    );
    if (!meta.ok) throw new Error(`WhatsApp media → ${meta.status}`);
    const { url, mime_type } = (await meta.json()) as {
      url: string;
      mime_type: string;
    };
    const file = await fetch(url, { headers: auth });
    if (!file.ok) throw new Error(`WhatsApp media → ${file.status}`);
    return {
      data: Buffer.from(await file.arrayBuffer()),
      mimeType: mime_type.split(';')[0],
    };
  }
}

/** Desarrollo y pruebas: el id del archivo es el contenido en base64. */
export class FakeWhatsAppMedia implements WhatsAppMedia {
  download(mediaId: string) {
    return Promise.resolve({
      data: Buffer.from(mediaId, 'base64'),
      mimeType: 'image/png',
    });
  }
}

/** Firma de Meta: X-Hub-Signature-256 = sha256=HMAC(app secret, cuerpo crudo). */
export function validMetaSignature(
  raw: Buffer | undefined,
  header: string | undefined,
  secret: string,
) {
  if (!raw || !header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(
    createHmac('sha256', secret).update(raw).digest('hex'),
  );
  const got = Buffer.from(header.slice(7));
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export interface InboundFile {
  phoneId?: string;
  messageId: string;
  from: string;
  mediaId: string;
  mimeType: string | null;
}

/** Saca del aviso de Meta los mensajes con imagen o documento. */
export function inboundFiles(body: unknown): InboundFile[] {
  const out: InboundFile[] = [];
  const entries =
    (
      body as {
        entry?: {
          changes?: {
            value?: {
              metadata?: { phone_number_id?: string };
              messages?: unknown[];
            };
          }[];
        }[];
      }
    )?.entry ?? [];
  for (const e of entries)
    for (const c of e.changes ?? [])
      for (const m of (c.value?.messages ?? []) as {
        id: string;
        from: string;
        type: string;
        image?: { id: string; mime_type?: string };
        document?: { id: string; mime_type?: string };
      }[]) {
        const media =
          m.type === 'image'
            ? m.image
            : m.type === 'document'
              ? m.document
              : undefined;
        if (media?.id)
          out.push({
            ...(c.value?.metadata?.phone_number_id
              ? { phoneId: c.value.metadata.phone_number_id }
              : {}),
            messageId: m.id,
            from: m.from,
            mediaId: media.id,
            mimeType: media.mime_type ?? null,
          });
      }
  return out;
}
