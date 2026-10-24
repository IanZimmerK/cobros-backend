import { PrismaClient } from '@prisma/client';
import { devAdminConfig, seedDevAdmin } from './dev-admin';

const prisma = new PrismaClient();

const plans = [
  {
    code: 'starter',
    whatsappAddonPriceCents: 1500000,
    description: 'Para empezar a recibir reservas online.',
    highlights: [
      'Agenda online 24/7',
      'Página de reservas propia',
      'Hasta 2 profesionales',
    ],
    featured: false,
    tier: 1,
    name: 'Starter',
    monthlyPriceCents: 1500000,
    yearlyPriceCents: 15000000,
    maxStaff: 2,
    maxMembers: 2,
    maxBranches: 1,
    maxResources: 3,
    features: ['bookings', 'public_portal'],
  },
  {
    code: 'pro',
    whatsappAddonPriceCents: 1500000,
    description: 'Señas y recordatorios para que nadie falte.',
    highlights: [
      'Señas con Mercado Pago',
      'Recordatorios automáticos',
      'Hasta 8 profesionales',
    ],
    featured: true,
    tier: 2,
    name: 'Pro',
    monthlyPriceCents: 3000000,
    yearlyPriceCents: 30000000,
    maxStaff: 8,
    maxMembers: 5,
    maxBranches: 2,
    maxResources: 10,
    features: ['bookings', 'public_portal', 'online_payments', 'reminders'],
  },
  {
    code: 'business',
    description: 'Todo el negocio en un solo lugar.',
    highlights: [
      'Caja y cuentas corrientes',
      'Inventario y reportes',
      'Avisos por WhatsApp incluidos',
      'Hasta 5 sucursales',
    ],
    featured: false,
    tier: 3,
    name: 'Business',
    monthlyPriceCents: 6000000,
    yearlyPriceCents: 60000000,
    maxStaff: 25,
    maxMembers: 15,
    maxBranches: 5,
    maxResources: 40,
    features: [
      'bookings',
      'public_portal',
      'online_payments',
      'reminders',
      'cash',
      'inventory',
      'reports',
      'whatsapp',
    ],
  },
  {
    code: 'enterprise',
    description: 'Cadenas y franquicias con necesidades a medida.',
    highlights: [
      'API e integraciones',
      'Sucursales ilimitadas',
      'Soporte dedicado',
    ],
    featured: false,
    tier: 4,
    name: 'Enterprise',
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    maxStaff: 1000,
    maxMembers: 500,
    maxBranches: 100,
    maxResources: 1000,
    features: [
      'bookings',
      'public_portal',
      'online_payments',
      'reminders',
      'cash',
      'inventory',
      'reports',
      'api',
      'whatsapp',
    ],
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
