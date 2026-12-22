import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { openSync, closeSync, statSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const [mode, file, container, user, database] = process.argv.slice(2);
function docker(args, stdio = ['ignore', 'pipe', 'inherit']) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio,
    windowsHide: true,
  });
}
if (
  mode === 'dump' &&
  file &&
  [container, user, database].every(
    (x) => x && /^[a-z0-9_][a-z0-9_.-]*$/i.test(x),
  )
) {
  const out = openSync(file, 'wx', 0o600);
  try {
    docker(
      [
        'exec',
        container,
        'pg_dump',
        '-Fc',
        '--no-owner',
        '--no-acl',
        '-U',
        user,
        '-d',
        database,
      ],
      ['ignore', out, 'inherit'],
    );
  } finally {
    closeSync(out);
  }
  console.log('Respaldo creado en bytes', statSync(file).size);
} else if (mode === 'verify' && file) {
  const name = 'saldix-restore-' + randomUUID();
  const input = openSync(file, 'r');
  let created = false;
  try {
    docker([
      'run',
      '--rm',
      '-d',
      '--name',
      name,
      '--network',
      'none',
      '--tmpfs',
      '/var/lib/postgresql/data',
      '-e',
      'POSTGRES_HOST_AUTH_METHOD=trust',
      'postgres:16',
    ]);
    created = true;
    for (let i = 0; i < 60; i++) {
      try {
        docker(
          ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'],
          ['ignore', 'ignore', 'ignore'],
        );
        break;
      } catch {
        await wait(500);
      }
    }
    docker(
      [
        'exec',
        '-i',
        name,
        'pg_restore',
        '--exit-on-error',
        '--single-transaction',
        '--no-owner',
        '--no-acl',
        '-U',
        'postgres',
        '-d',
        'postgres',
      ],
      [input, 'inherit', 'inherit'],
    );
    const query = (sql) =>
      docker([
        'exec',
        name,
        'psql',
        '-U',
        'postgres',
        '-At',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ]).trim();
    const counts = {};
    for (const table of [
      'Business',
      'Customer',
      'Debt',
      'Payment',
      'Allocation',
      'User',
      ...(query(`SELECT to_regclass('\"AccountLink\"') IS NOT NULL`) === 't'
        ? ['AccountLink']
        : []),
    ]) {
      counts[table] = Number(query('SELECT count(*) FROM "' + table + '"'));
    }
    console.log('Restauración aislada verificada', counts);
    for (const [table, field, fk] of [
      ['Debt', 'paidCents', 'debtId'],
      ['Payment', 'allocatedCents', 'paymentId'],
    ]) {
      const mismatch = query(
        'SELECT count(*) FROM "' +
          table +
          '" t LEFT JOIN (SELECT "' +
          fk +
          '" id, sum("amountCents") n FROM "Allocation" WHERE "reversedAt" IS NULL GROUP BY 1) a ON t.id=a.id WHERE t."' +
          field +
          '" <> coalesce(a.n,0)',
      );
      if (mismatch !== '0')
        throw Error(
          'Hay ' + mismatch + ' diferencias de imputación en ' + table,
        );
    }
    console.log('Saldos conciliados');
  } finally {
    closeSync(input);
    if (created) docker(['stop', name]);
  }
} else {
  throw Error('Usá dump archivo contenedor usuario base, o verify archivo');
}
