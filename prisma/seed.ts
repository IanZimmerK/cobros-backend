import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const plans = [
  {
    code: 'starter',
    name: 'Starter',
    monthlyPriceCents: 1500000,
    yearlyPriceCents: 15000000,
    maxStaff: 2,
    maxBranches: 1,
    maxResources: 3,
    features: ['bookings', 'public_portal'],
  },
  {
    code: 'pro',
    name: 'Pro',
    monthlyPriceCents: 3000000,
    yearlyPriceCents: 30000000,
    maxStaff: 8,
    maxBranches: 2,
    maxResources: 10,
    features: ['bookings', 'public_portal', 'online_payments', 'reminders'],
  },
  {
    code: 'business',
    name: 'Business',
    monthlyPriceCents: 6000000,
    yearlyPriceCents: 60000000,
    maxStaff: 25,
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
    ],
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    maxStaff: 1000,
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
    ],
  },
];

async function main() {
  for (const plan of plans) {
    await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      update: plan,
      create: plan,
    });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
