import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionPlan } from '@prisma/client';
import { ArrayUnique, IsArray, IsIn, IsInt, Max, Min } from 'class-validator';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

const keys = ['mercadopago', 'whatsapp', 'batch'] as const;
type Key = (typeof keys)[number];
export class SelectionDto {
  @IsInt() @Min(1) @Max(15) members!: number;
  @IsArray() @ArrayUnique() @IsIn(keys, { each: true }) modules!: Key[];
}
export const modular = (code: string) => code.startsWith('flex-');
export const lowerPlan = (
  current: SubscriptionPlan,
  next: SubscriptionPlan,
  yearly = false,
) => {
  if (!modular(current.code) && !modular(next.code))
    return next.tier < current.tier;
  return yearly
    ? next.yearlyPriceCents <= current.yearlyPriceCents
    : next.monthlyPriceCents <= current.monthlyPriceCents;
};
const catalog = {
  mercadopago: ['Mercado Pago', 700000],
  whatsapp: ['WhatsApp automático', 800000],
  batch: ['Envíos por lote', 500000],
  seat: ['Usuario extra', 300000],
} as const;
function rate(key: keyof typeof catalog, config: ConfigService) {
  const raw = config.get<string>('MODULE_' + key.toUpperCase() + '_CENTS');
  if (
    !raw &&
    config.get('NODE_ENV') !== 'production' &&
    config.get('BILLING_PROVIDER', 'fake') === 'fake'
  )
    return catalog[key][1];
  if (!raw || !/^\d+$/.test(raw) || Number(raw) > 10000000 || Number(raw) < 1)
    throw new ServiceUnavailableException(
      'Falta configurar el precio de ' + catalog[key][0],
    );
  return Number(raw);
}
/** Tope mensual de mensajes del módulo WhatsApp automático. */
export function whatsappLimit(config: ConfigService) {
  const n = Number(config.get<string>('MODULE_WHATSAPP_MONTHLY_LIMIT', '300'));
  if (!Number.isSafeInteger(n) || n < 1 || n > 100000)
    throw new ServiceUnavailableException(
      'Revisá MODULE_WHATSAPP_MONTHLY_LIMIT.',
    );
  return n;
}

export function priceModules(
  selection: SelectionDto,
  plans: SubscriptionPlan[],
  config: ConfigService,
) {
  const starter = plans.find((p) => p.code === 'starter');
  if (!starter || starter.monthlyPriceCents <= 0)
    throw new ServiceUnavailableException('El plan base no está disponible.');
  const chosen = keys.filter((k) => selection.modules.includes(k));
  if (chosen.includes('batch') && !chosen.includes('whatsapp'))
    throw new BadRequestException('Los lotes requieren WhatsApp automático.');
  const maxMembers = Math.max(starter.maxMembers, selection.members);
  const features = new Set(starter.features);
  const lines = [
    {
      key: 'base',
      label: 'Base · ' + starter.maxMembers + ' usuarios',
      quantity: 1,
      cents: starter.monthlyPriceCents,
    },
  ];
  function add(key: keyof typeof catalog, quantity = 1) {
    const cents = rate(key, config) * quantity;
    lines.push({ key, label: catalog[key][0], quantity, cents });
  }
  if (chosen.includes('mercadopago') && !features.has('online_payments')) {
    add('mercadopago');
    features.add('online_payments');
  }
  if (chosen.includes('whatsapp')) {
    if (!features.has('whatsapp') || !features.has('reminders'))
      add('whatsapp');
    features.add('whatsapp');
    features.add('reminders');
  }
  if (chosen.includes('batch')) {
    add('batch');
    features.add('batch');
  }
  if (maxMembers > starter.maxMembers)
    add('seat', maxMembers - starter.maxMembers);
  const total = lines.reduce((n, line) => n + line.cents, 0);
  const bundle = plans
    .filter(
      (p) =>
        ['pro', 'business'].includes(p.code) &&
        p.monthlyPriceCents > 0 &&
        p.maxMembers >= maxMembers &&
        [...features].every((f) =>
          f === 'batch' ? p.code === 'business' : p.features.includes(f),
        ),
    )
    .sort((a, b) => a.monthlyPriceCents - b.monthlyPriceCents)[0];
  const modules = lines
    .filter((line) => chosen.some((key) => key === line.key))
    .map((line) => line.cents)
    .sort((a, b) => b - a);
  const savings = Math.round(
    modules.slice(1).reduce((sum, cents) => sum + cents, 0) / 5,
  );
  if (bundle && bundle.monthlyPriceCents < total - savings)
    lines.push({
      key: 'discount',
      label: 'Descuento por paquete ' + bundle.name,
      quantity: 1,
      cents: bundle.monthlyPriceCents - total,
    });
  else if (savings > 0)
    lines.push({
      key: 'discount',
      label: '20 % en módulos adicionales (excepto el más caro)',
      quantity: 1,
      cents: -savings,
    });
  const monthlyPriceCents = lines.reduce((n, line) => n + line.cents, 0);
  // Apply Starter's annual ratio once, rounding half up to whole cents.
  const monthly = BigInt(starter.monthlyPriceCents);
  const annual = starter.yearlyPriceCents;
  const yearlyPriceCents =
    annual > 0 && annual < starter.monthlyPriceCents * 12
      ? Number(
          (BigInt(monthlyPriceCents) * BigInt(annual) + monthly / BigInt(2)) /
            monthly,
        )
      : monthlyPriceCents * 12;
  if (yearlyPriceCents > 2147483647)
    throw new ServiceUnavailableException(
      'El precio supera el límite de facturación.',
    );
  const details = {
    lines,
    features: [...features],
    // Con el número de Saldix los mensajes los paga Saldix: el módulo trae tope.
    whatsappMonthlyLimit: chosen.includes('whatsapp')
      ? whatsappLimit(config)
      : null,
    maxMembers,
    monthlyPriceCents,
    yearlyPriceCents,
    trialDays: starter.trialDays,
  };
  const code =
    'flex-' +
    createHash('sha256')
      .update(JSON.stringify(details))
      .digest('hex')
      .slice(0, 24);
  return { ...details, code };
}
export async function quoteModules(
  db: PrismaService,
  config: ConfigService,
  selection: SelectionDto,
) {
  const plans = await db.subscriptionPlan.findMany({
    where: {
      active: true,
      isCustom: false,
      code: { in: ['starter', 'pro', 'business'] },
    },
  });
  return priceModules(selection, plans, config);
}
export async function resolveModules(
  db: PrismaService,
  config: ConfigService,
  selection: SelectionDto,
  code: string,
) {
  const { lines, ...quote } = await quoteModules(db, config, selection);
  if (quote.code !== code)
    throw new ConflictException(
      'Cambió la propuesta. Volvé a consultar el precio.',
    );
  // Identical quotes share an immutable, private catalog entry. No tenant data.
  const create = {
    ...quote,
    isCustom: true,
    active: true,
    tier: 1,
    name: 'Saldix Flex',
    highlights: lines.map(
      (l) =>
        l.label +
        (l.quantity > 1 ? ' × ' + l.quantity : '') +
        ' · ' +
        new Intl.NumberFormat('es-AR', {
          style: 'currency',
          currency: 'ARS',
        }).format(l.cents / 100),
    ),
  };
  return db.subscriptionPlan.upsert({ where: { code }, create, update: {} });
}
