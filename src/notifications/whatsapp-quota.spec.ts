import {
  TRIAL_WHATSAPP_LIMIT,
  hasFeature,
  whatsappMonthlyLimit,
} from '../billing/pricing';
import { monthStart, quotaBlock } from './whatsapp-quota';

const plan = (
  features: string[],
  limit: number | null,
  addon: number | null = 1500000,
) => ({
  features,
  whatsappAddonPriceCents: addon,
  whatsappMonthlyLimit: limit,
});

describe('tope mensual de WhatsApp', () => {
  it('con WhatsApp en el plan rige el tope del plan', () => {
    expect(
      whatsappMonthlyLimit({
        status: 'active',
        whatsappAddon: false,
        plan: plan(['whatsapp'], 1500),
      }),
    ).toBe(1500);
  });
  it('con el adicional contratado también', () => {
    expect(
      whatsappMonthlyLimit({
        status: 'active',
        whatsappAddon: true,
        plan: plan([], 300),
      }),
    ).toBe(300);
  });
  it('sin WhatsApp: cupo chico en la prueba y nada después', () => {
    expect(
      whatsappMonthlyLimit({
        status: 'trialing',
        whatsappAddon: false,
        plan: plan([], 300),
      }),
    ).toBe(TRIAL_WHATSAPP_LIMIT);
    expect(
      whatsappMonthlyLimit({
        status: 'active',
        whatsappAddon: false,
        plan: plan([], 300),
      }),
    ).toBe(0);
  });
  it('null es sin tope', () => {
    expect(
      whatsappMonthlyLimit({
        status: 'active',
        whatsappAddon: false,
        plan: plan(['whatsapp'], null),
      }),
    ).toBeNull();
    expect(quotaBlock({ used: 99999, limit: null, trial: false })).toBeNull();
  });
  it('bloquea al llegar al tope y explica por qué', () => {
    expect(quotaBlock({ used: 299, limit: 300, trial: false })).toBeNull();
    expect(quotaBlock({ used: 300, limit: 300, trial: false })).toContain(
      'tope de 300',
    );
    expect(quotaBlock({ used: 0, limit: 0, trial: false })).toContain(
      'no incluye WhatsApp',
    );
  });
  it('el mes se cuenta en la zona horaria del negocio', () => {
    // 1 de enero 01:00 UTC = 31 de diciembre 22:00 en Argentina.
    const now = new Date('2027-01-01T01:00:00Z');
    expect(
      monthStart('America/Argentina/Buenos_Aires', now).toISOString(),
    ).toBe('2026-12-01T00:00:00.000Z');
  });
  it('en la prueba gratis el cupo es el de la prueba, aunque el plan tenga más', () => {
    expect(
      whatsappMonthlyLimit({
        status: 'trialing',
        whatsappAddon: false,
        plan: plan(['whatsapp'], 1500),
      }),
    ).toBe(TRIAL_WHATSAPP_LIMIT);
    expect(TRIAL_WHATSAPP_LIMIT).toBe(100);
    expect(quotaBlock({ used: 100, limit: 100, trial: true })).toContain(
      'prueba gratis',
    );
  });
  it('en la prueba gratis están todas las funciones', () => {
    const starter = { features: [] as string[] };
    expect(hasFeature({ status: 'trialing', plan: starter }, 'reminders')).toBe(
      true,
    );
    expect(hasFeature({ status: 'active', plan: starter }, 'reminders')).toBe(
      false,
    );
    expect(
      hasFeature(
        { status: 'active', plan: { features: ['reminders'] } },
        'reminders',
      ),
    ).toBe(true);
    expect(hasFeature(null, 'reminders')).toBe(false);
  });
});
