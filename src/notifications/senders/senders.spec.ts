import { metaError } from './senders';

describe('metaError', () => {
  it('incluye el código y el detalle de Meta', async () => {
    const res = new Response(
      JSON.stringify({
        error: {
          code: 132001,
          message: 'x',
          error_data: {
            details:
              'template name (recordatorio_vencimiento) does not exist in es_AR',
          },
        },
      }),
      { status: 400 },
    );
    expect(await metaError(res)).toBe(
      'WhatsApp respondió 400 (#132001): template name (recordatorio_vencimiento) does not exist in es_AR',
    );
  });
  it('sin cuerpo, solo el estado', async () => {
    expect(await metaError(new Response('nope', { status: 500 }))).toBe(
      'WhatsApp respondió 500',
    );
  });
});
