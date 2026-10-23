import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { isEmail } from 'class-validator';

export function devAdminConfig(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV !== 'development') {
    throw new Error('El seed Super Admin requiere NODE_ENV=development.');
  }
  const database = new URL(env.DATABASE_URL ?? '');
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
    [...database.searchParams.keys()].some((key) =>
      ['host', 'hostaddr'].includes(key.toLowerCase()),
    )
  ) {
    throw new Error('El seed Super Admin solo permite una base local.');
  }
  const email = env.DEV_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.DEV_ADMIN_PASSWORD;
  if (!email || !isEmail(email)) {
    throw new Error('Definí DEV_ADMIN_EMAIL con un email válido.');
  }
  if (!password || password.length < 16 || Buffer.byteLength(password) > 72) {
    throw new Error(
      'DEV_ADMIN_PASSWORD debe tener al menos 16 caracteres y como máximo 72 bytes.',
    );
  }
  return { email, password };
}

export async function seedDevAdmin(
  prisma: PrismaClient,
  { email, password }: ReturnType<typeof devAdminConfig>,
) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // Nunca promover ni reemplazar la contraseña de una cuenta existente.
    if (
      existing.platformRole !== 'SUPER_ADMIN' ||
      !(await bcrypt.compare(password, existing.passwordHash))
    ) {
      throw new Error(
        'Ese email ya existe con otro rol o contraseña. Usá un email de prueba nuevo.',
      );
    }
    console.log('Super Admin local ya configurado; sin cambios.');
    return;
  }
  await prisma.user.create({
    data: {
      email,
      passwordHash: await bcrypt.hash(password, 10),
      firstName: 'Super Admin',
      lastName: 'Desarrollo',
      platformRole: 'SUPER_ADMIN',
    },
  });
  console.log('Super Admin local creado.');
}
