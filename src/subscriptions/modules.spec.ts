import { chargeAmount } from '../billing/pricing';
import { ConfigService } from '@nestjs/config';
import type { SubscriptionPlan } from '@prisma/client';
import { priceModules, lowerPlan } from './modules';
const plan = (
  code: string,
  monthlyPriceCents: number,
  maxMembers: number,
  features: string[] = [],
) =>
  ({
    code,
    monthlyPriceCents,
    maxMembers,
    features,
    trialDays: 14,
    yearlyPriceCents: 10 * monthlyPriceCents,
  }) as SubscriptionPlan;
const starter = plan('starter', 1500000, 2);
const pro = plan('pro', 3000000, 5, [
  'online_payments',
  'whatsapp',
  'reminders',
]);
const config = new ConfigService({
  NODE_ENV: 'test',
  MODULE_SEAT_CENTS: '300000',
  MODULE_BATCH_CENTS: '500000',
  MODULE_MERCADOPAGO_CENTS: '700000',
  MODULE_WHATSAPP_CENTS: '800000',
});
describe('Saldix Flex', () => {
  it('incluye dos usuarios y respeta el precio máximo del paquete compatible', () => {
    const quote = priceModules(
      { members: 5, modules: ['mercadopago', 'whatsapp'] },
      [starter, pro],
      config,
    );
    expect(quote.lines.at(-1)).toMatchObject({
      key: 'discount',
      cents: -900000,
    });
    expect(quote.monthlyPriceCents).toBe(3000000);
    expect(quote.yearlyPriceCents).toBe(30000000);
    expect(quote.code).toBe(
      priceModules(
        { members: 5, modules: ['whatsapp', 'mercadopago'] },
        [starter, pro],
        config,
      ).code,
    );
  });
  it('no usa el tope de Pro para lotes', () => {
    const quote = priceModules(
      { members: 2, modules: ['mercadopago', 'batch', 'whatsapp'] },
      [starter, pro],
      config,
    );
    expect(quote.monthlyPriceCents).toBe(3260000);
    expect(quote.features).toContain('batch');
  });
  it('mantiene el precio de un módulo y cobra la tarifa anual cotizada', () => {
    const quote = priceModules(
      { members: 2, modules: ['mercadopago'] },
      [starter],
      config,
    );
    expect(quote.monthlyPriceCents).toBe(2200000);
    expect(quote.yearlyPriceCents).toBe(22000000);
    expect(
      chargeAmount(
        { ...quote, whatsappAddonPriceCents: null },
        'YEARLY',
        false,
      ),
    ).toBe(22000000);
  });
  it('descuenta el módulo menor sin descontar usuarios ni acumular paquetes', () => {
    const quote = priceModules(
      { members: 3, modules: ['whatsapp', 'mercadopago'] },
      [starter, { ...pro, monthlyPriceCents: 3200000 }],
      config,
    );
    expect(quote.monthlyPriceCents).toBe(3160000);
    expect(quote.lines.at(-1)?.cents).toBe(-140000);
    expect(quote.yearlyPriceCents).toBe(31600000);
  });
  it('un proveedor real tampoco usa importes de prueba en desarrollo', () => {
    expect(() =>
      priceModules(
        { members: 1, modules: ['whatsapp'] },
        [starter],
        new ConfigService({
          NODE_ENV: 'development',
          BILLING_PROVIDER: 'mercadopago',
          MODULE_WHATSAPP_CENTS: '',
        }),
      ),
    ).toThrow('Falta configurar');
  });
  it('sin tarifas aprobadas no aplica precios ilustrativos en producción', () => {
    expect(() =>
      priceModules(
        { members: 2, modules: ['mercadopago'] },
        [starter],
        new ConfigService({
          NODE_ENV: 'production',
          MODULE_MERCADOPAGO_CENTS: '',
        }),
      ),
    ).toThrow('Falta configurar');
  });
  it('un cambio de módulos al mismo precio se programa sin otro cobro inmediato', () => {
    expect(
      lowerPlan(plan('flex-1', 2200000, 2), plan('flex-2', 2200000, 2)),
    ).toBe(true);
  });
});
