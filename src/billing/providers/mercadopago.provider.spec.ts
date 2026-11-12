import { createHmac } from 'crypto';
import { InvalidWebhookSignatureError } from './billing-provider';
import {
  isPayerRejection,
  MercadoPagoBillingProvider,
} from './mercadopago.provider';

const SECRET = 'secreto-de-prueba';
const provider = new MercadoPagoBillingProvider('token', SECRET);

function signed(
  dataId: string,
  opts: { ts?: number; requestId?: string; secret?: string } = {},
) {
  const ts = String(opts.ts ?? Date.now());
  const requestId = opts.requestId ?? 'req-1';
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const v1 = createHmac('sha256', opts.secret ?? SECRET)
    .update(manifest)
    .digest('hex');
  return {
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    query: { 'data.id': dataId, type: 'subscription_authorized_payment' },
    body: {
      id: 987,
      type: 'subscription_authorized_payment',
      action: 'created',
      data: { id: dataId },
    },
  };
}

describe('MercadoPagoBillingProvider.parseWebhook', () => {
  it('acepta una notificación firmada y extrae el recurso', () => {
    expect(provider.parseWebhook(signed('ABC123'))).toEqual({
      eventKey: '987',
      topic: 'payment',
      resourceId: 'abc123',
    });
  });

  it('rechaza firmas con otro secreto', () => {
    expect(() =>
      provider.parseWebhook(signed('1', { secret: 'otro' })),
    ).toThrow(InvalidWebhookSignatureError);
  });

  it('rechaza si se altera el recurso firmado', () => {
    const req = signed('111');
    req.query['data.id'] = '222';
    expect(() => provider.parseWebhook(req)).toThrow(
      InvalidWebhookSignatureError,
    );
  });

  it('rechaza notificaciones viejas (replay)', () => {
    expect(() =>
      provider.parseWebhook(signed('1', { ts: Date.now() - 60 * 60 * 1000 })),
    ).toThrow(InvalidWebhookSignatureError);
  });

  it('ignora tópicos que no son de suscripciones', () => {
    const req = signed('5');
    req.body.type = 'payment';
    req.query.type = 'payment';
    expect(provider.parseWebhook(req)).toBeNull();
  });
});

describe('rechazo del pagador', () => {
  it.each([
    '{"message":"User bad request","status":400}',
    '{"message":"Both payer and collector must be real or test users","status":400}',
    '{"message":"Payer and collector cannot be the same user","status":400}',
  ])('reconoce %s', (body) => {
    expect(isPayerRejection(body)).toBe(true);
  });

  it('no confunde otros errores de validación', () => {
    expect(
      isPayerRejection(
        '{"message":"Invalid value for back_url, must be a valid URL","status":400}',
      ),
    ).toBe(false);
  });
});
