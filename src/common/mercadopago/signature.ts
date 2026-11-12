import { createHmac, timingSafeEqual } from 'crypto';
import {
  firstHeader,
  InvalidWebhookSignatureError,
  WebhookRequest,
} from '../../billing/providers/billing-provider';

/** Notificaciones con firma más vieja que esto se rechazan (anti-replay). */
const MAX_SIGNATURE_AGE_MS = 15 * 60 * 1000;

export interface MercadoPagoNotification {
  /** data.id normalizado (en minúsculas si es alfanumérico, como firma Mercado Pago). */
  dataId: string;
  type: string;
  /** Identificador de la notificación para descartar duplicados. */
  eventKey: string;
}

const asString = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Valida la firma de una notificación de Mercado Pago: header x-signature
 * "ts=…,v1=…" con HMAC-SHA256(secret, "id:{data.id};request-id:{x-request-id};ts:{ts};").
 * Lanza InvalidWebhookSignatureError si no es auténtica o es vieja.
 */
export function verifyMercadoPagoNotification(
  req: WebhookRequest,
  secret: string,
  now = Date.now(),
): MercadoPagoNotification {
  const body = (req.body ?? {}) as {
    id?: string | number;
    type?: string;
    action?: string;
    data?: { id?: string | number };
  };
  const rawId = asString(req.query['data.id']) || String(body.data?.id ?? '');
  const dataId = /^[a-z0-9]+$/i.test(rawId) ? rawId.toLowerCase() : rawId;

  const signature = firstHeader(req.headers['x-signature']) ?? '';
  const requestId = firstHeader(req.headers['x-request-id']) ?? '';
  const parts = Object.fromEntries(
    signature.split(',').map((p) => p.trim().split('=') as [string, string]),
  );
  const { ts, v1 } = parts;
  if (!ts || !v1 || !dataId) throw new InvalidWebhookSignatureError();

  const manifest = `id:${dataId};${requestId ? `request-id:${requestId};` : ''}ts:${ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(v1);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new InvalidWebhookSignatureError();
  }
  const tsMs = Number(ts) < 1e12 ? Number(ts) * 1000 : Number(ts);
  if (
    !/^\d+$/.test(ts) ||
    !Number.isFinite(tsMs) ||
    Math.abs(now - tsMs) > MAX_SIGNATURE_AGE_MS
  ) {
    throw new InvalidWebhookSignatureError();
  }

  const type =
    body.type ?? (asString(req.query.type) || asString(req.query.topic));
  return {
    dataId,
    type,
    eventKey: body.id
      ? String(body.id)
      : `${type}:${dataId}:${body.action ?? ''}:${ts}`,
  };
}

/**
 * Notificación en el formato viejo (IPN): `?topic=…&id=…`, sin `data.id` ni
 * firma. Mercado Pago las manda a la notification_url además del webhook
 * firmado. No se procesan; se responden 200 para que no las reintente.
 */
export function isLegacyIpn(req: WebhookRequest): boolean {
  const body = (req.body ?? {}) as { data?: { id?: unknown } };
  return (
    asString(req.query.topic) !== '' &&
    asString(req.query['data.id']) === '' &&
    body.data?.id === undefined
  );
}
