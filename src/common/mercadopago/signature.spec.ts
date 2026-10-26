import { createHmac } from 'crypto';
import { verifyMercadoPagoNotification } from './signature';
import { InvalidWebhookSignatureError } from '../../billing/providers/billing-provider';

const secret = 'test-webhook-secret';
const now = 1_800_000_000_000;
function notification(ts: string) {
  const manifest = `id:abc123;request-id:req;ts:${ts};`;
  const hash = createHmac('sha256', secret).update(manifest).digest('hex');
  return {
    headers: { 'x-signature': `ts=${ts},v1=${hash}`, 'x-request-id': 'req' },
    query: { 'data.id': 'ABC123' },
    body: { type: 'payment' },
  };
}

describe('firma Mercado Pago', () => {
  it.each([String(now), String(now / 1000)])(
    'acepta un timestamp vigente (%s)',
    (ts) => {
      expect(
        verifyMercadoPagoNotification(notification(ts), secret, now).dataId,
      ).toBe('abc123');
    },
  );
  it.each([
    'NaN',
    'Infinity',
    'abc',
    String(now - 16 * 60_000),
    String(now + 16 * 60_000),
  ])('rechaza timestamps inválidos o fuera de ventana (%s)', (ts) => {
    expect(() =>
      verifyMercadoPagoNotification(notification(ts), secret, now),
    ).toThrow(InvalidWebhookSignatureError);
  });
});
