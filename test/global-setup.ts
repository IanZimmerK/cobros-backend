import { execFileSync } from 'child_process';

/**
 * Las pruebas E2E corren contra una base propia (E2E_DATABASE_URL), nunca la
 * de desarrollo: se aplican las migraciones y se cargan los planes.
 */
export default function globalSetup() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url)
    throw new Error(
      'Definí E2E_DATABASE_URL con una base de Postgres vacía para las pruebas E2E',
    );
  const env = { ...process.env, DATABASE_URL: url };
  const cli = require.resolve('../node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], {
    env,
    stdio: 'inherit',
  });
  execFileSync(process.execPath, [cli, 'db', 'seed'], {
    env,
    stdio: 'inherit',
  });
}
