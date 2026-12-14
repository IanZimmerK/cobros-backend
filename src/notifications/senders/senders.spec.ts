import {
  CloudApiWhatsAppSender,
  metaError,
  withoutArgentineNine,
} from './senders';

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

describe('CloudApiWhatsAppSender', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const reply = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  it('si un celular argentino no está en la lista de prueba, reintenta sin el 9', async () => {
    const sent: string[] = [];
    global.fetch = jest.fn((_url: string, init: RequestInit) => {
      const to = (JSON.parse(init.body as string) as { to: string }).to;
      sent.push(to);
      return to === '5493795139013'
        ? reply(400, {
            error: { code: 131030, message: 'not in allowed list' },
          })
        : reply(200, { messages: [{ id: 'wamid.1' }] });
    });
    const s = new CloudApiWhatsAppSender('t', '1', 'es_AR');
    await expect(
      s.send({ to: '5493795139013', template: 'x', params: [] }),
    ).resolves.toEqual({ messageId: 'wamid.1' });
    expect(sent).toEqual(['5493795139013', '543795139013']);
  });

  it('otros errores no reintentan y muestran el detalle', async () => {
    global.fetch = jest.fn(() =>
      reply(400, {
        error: { code: 132001, error_data: { details: 'no existe' } },
      }),
    );
    const s = new CloudApiWhatsAppSender('t', '1', 'es_AR');
    await expect(
      s.send({ to: '5493795139013', template: 'x', params: [] }),
    ).rejects.toThrow('(#132001): no existe');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('withoutArgentineNine solo toca celulares argentinos', () => {
    expect(withoutArgentineNine('5491155550000')).toBe('541155550000');
    expect(withoutArgentineNine('5215555555555')).toBeNull();
  });
});
