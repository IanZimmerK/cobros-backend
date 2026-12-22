import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, appendFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const [folder, container, user, database] = process.argv.slice(2);
mkdirSync(folder, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replaceAll(':', '-');
const file = join(folder, 'saldix-' + stamp + '.dump');
const script = fileURLToPath(new URL('./backup.mjs', import.meta.url));
const run = (...args) =>
  execFileSync(process.execPath, [script, ...args], {
    windowsHide: true,
    stdio: 'inherit',
  });
try {
  run('dump', file + '.partial', container, user, database);
  run('verify', file + '.partial');
  renameSync(file + '.partial', file);
  appendFileSync(
    join(folder, 'backup.log'),
    stamp + ' OK ' + statSync(file).size + ' bytes\n',
  );
} catch (error) {
  appendFileSync(join(folder, 'backup.log'), stamp + ' ERROR\n');
  throw error;
}
