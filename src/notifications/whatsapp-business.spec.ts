import { ConfigService } from '@nestjs/config';
import { BusinessWhatsApp } from './whatsapp-business';
import { TEMPLATES } from '../reminders/templates';
import { PrismaService } from '../prisma/prisma.service';

describe('WhatsApp por negocio', () => {
  afterEach(() => jest.restoreAllMocks());
  it('valida número, cifra credenciales, verifica plantillas y aísla el remitente', async () => {
    let row:
      | {
          businessId: string;
          phoneId: string;
          templates: string[];
          tokenEnc: string;
        }
      | undefined;
    const db = {
      businessSubscription: {
        findUnique: () => ({
          status: 'active',
          plan: { features: ['whatsapp'] },
        }),
      },
      whatsAppConnection: {
        findUnique: ({
          where,
        }: {
          where: { businessId?: string; phoneId?: string };
        }) =>
          row &&
          (where.businessId === row.businessId || where.phoneId === row.phoneId)
            ? row
            : null,
        create: ({ data }: { data: NonNullable<typeof row> }) => {
          row = data;
        },
      },
    };
    const wa = new BusinessWhatsApp(
      db as unknown as PrismaService,
      new ConfigService({
        WHATSAPP_PROVIDER: 'cloud',
        WHATSAPP_APP_ID: '123',
        WHATSAPP_APP_SECRET: 'test',
        WHATSAPP_CONFIG_ID: '456',
        TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
      }),
    );
    const request = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'));
    for (const response of [
      { access_token: 'private-test-token' },
      {
        data: [
          {
            id: '18',
            display_phone_number: '123',
            code_verification_status: 'VERIFIED',
          },
        ],
      },
      {
        data: Object.entries(TEMPLATES).map(([name, text]) => ({
          name,
          category: name === 'resumen_diario_duenio' ? 'MARKETING' : 'UTILITY',
          status: 'APPROVED',
          language: 'es_AR',
          components: [{ type: 'BODY', text }],
        })),
      },
      { success: true },
      { messages: [{ id: 'ok' }] },
    ])
      request.mockResolvedValueOnce(Response.json(response));
    await wa.connect('a', { code: 'temporary', phoneId: '18', wabaId: '56' });
    expect(row?.tokenEnc).not.toContain('private-test-token');
    expect(await wa.ready('a', 'resumen_diario_duenio')).toBe(false);
    expect(await wa.ready('a', 'saldo_vencido')).toBe(true);
    expect(await wa.inbound('19')).toBeNull();
    expect(await wa.inbound('18')).toEqual({
      businessId: 'a',
      token: 'private-test-token',
    });
    const msg = { to: '123', template: 'saldo_vencido', params: [] };
    await expect(wa.send({ ...msg, businessId: 'b' })).rejects.toThrow();
    expect(await wa.send({ ...msg, businessId: 'a' })).toEqual({
      messageId: 'ok',
    });
    expect(request.mock.calls[4][0]).toBe(
      'https://graph.facebook.com/v25.0/18/messages',
    );
  });
});
