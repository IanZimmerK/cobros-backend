import { PrismaClient } from '@prisma/client';
import { devAdminConfig, seedDevAdmin } from './dev-admin';

const prisma = new PrismaClient();

const plans = [
  {
    code: 'starter',
    whatsappMonthlyLimit: 300,
    whatsappAddonPriceCents: 1500000,
    description: 'Para ordenar las deudas de tus clientes.',
    highlights: [
      'Clientes y deudas en un solo lugar',
      'Importación desde Excel',
      'Hasta 2 usuarios',
    ],
    featured: false,
    tier: 1,
    name: 'Starter',
    monthlyPriceCents: 1500000,
    yearlyPriceCents: 15000000,
    maxMembers: 2,
    features: [],
  },
  {
    code: 'pro',
    whatsappMonthlyLimit: 600,
    whatsappAddonPriceCents: null,
    description: 'Cobros de Mercado Pago imputados solos y recordatorios.',
    highlights: [
      'Conexión con Mercado Pago',
      'Recordatorios automáticos',
      'Hasta 5 usuarios',
    ],
    featured: true,
    tier: 2,
    name: 'Pro',
    monthlyPriceCents: 3000000,
    yearlyPriceCents: 30000000,
    maxMembers: 5,
    features: ['online_payments', 'reminders', 'whatsapp'],
  },
  {
    code: 'business',
    whatsappMonthlyLimit: 1500,
    description: 'Cobranza completa con avisos por WhatsApp.',
    highlights: [
      'Recordatorios y recibos por WhatsApp (hasta 1.500 por mes)',
      'Detección de comprobantes falsos',
      'Hasta 15 usuarios',
    ],
    featured: false,
    tier: 3,
    name: 'Business',
    monthlyPriceCents: 6000000,
    yearlyPriceCents: 60000000,
    maxMembers: 15,
    features: ['online_payments', 'reminders', 'whatsapp'],
  },
  {
    code: 'enterprise',
    whatsappMonthlyLimit: null,
    description: 'Distribuidoras grandes con necesidades a medida.',
    highlights: [
      'API e integraciones',
      'Usuarios ilimitados',
      'Soporte dedicado',
    ],
    featured: false,
    tier: 4,
    name: 'Enterprise',
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    maxMembers: 500,
    features: ['online_payments', 'reminders', 'api', 'whatsapp'],
  },
];

async function main() {
  // Validar antes de cualquier escritura. El seed normal solo carga planes.
  const admin = process.argv.includes('--dev-admin')
    ? devAdminConfig(process.env)
    : undefined;
  if (admin) {
    await seedDevAdmin(prisma, admin);
    return;
  }
  for (const plan of plans) {
    await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      update: plan,
      create: plan,
    });
  }
}

main()
  .catch(() => {
    // Los errores de Prisma pueden incluir argumentos de consultas; no loguear secretos.
    console.error(
      'No se pudo completar el seed. Revisá la conexión, las variables requeridas y que el email no exista con otro rol o contraseña.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
