import { PrismaClient } from '@prisma/client';

/**
 * Da (o quita, con --revoke) el rol de Super Admin a un usuario existente.
 *   npm run admin:promote -- persona@turnix.app
 *   npm run admin:promote -- persona@turnix.app --revoke
 */
const prisma = new PrismaClient();

async function main() {
  const [email, flag] = process.argv.slice(2);
  if (!email)
    throw new Error('Uso: npm run admin:promote -- <email> [--revoke]');
  const user = await prisma.user.update({
    where: { email: email.toLowerCase() },
    data: { platformRole: flag === '--revoke' ? 'USER' : 'SUPER_ADMIN' },
    select: { email: true, platformRole: true },
  });
  console.log(`${user.email}: ${user.platformRole}`);
}

main()
  .catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
