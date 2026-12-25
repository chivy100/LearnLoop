// Root `npm run migrate`: run the two approved migration profiles in order with the same guard flags.
// Without --apply each profile only prints its plan. Applying needs --apply and --confirm-database.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
// Without a database name: the project's own local database (created on a fresh clone).
if (args.length === 0 || args.every((arg, index) => ['--port', '--dir'].includes(arg) || ['--port', '--dir'].includes(args[index - 1]))) {
  const local = fileURLToPath(new URL('local-mysql.mjs', import.meta.url));
  process.exit(spawnSync(process.execPath, [local, 'migrate', ...args], { stdio: 'inherit' }).status ?? 1);
}
if (!args.includes('--database')) {
  console.error('Usage: npm run migrate -- --database <schema> [--apply --confirm-database <schema>]');
  process.exit(1);
}

const backend = fileURLToPath(new URL('../backend/', import.meta.url));
// Later files win, so the dedicated migrator file overrides the runtime one when both exist.
const envFlags = ['.env', '../.env', '.env.migrator', '../.env.migrator'].map((file) => `--env-file-if-exists=${file}`);
// --profile runs one profile only: the migrator's grants have to be replaced between the two.
const chosen = args.indexOf('--profile');
const profiles = chosen === -1 ? ['g5-foundation', 'g6-domain'] : args.splice(chosen, 2).slice(1);
for (const profile of profiles) {
  const { status } = spawnSync(process.execPath, [...envFlags, 'src/cli/migrate.js', '--profile', profile, ...args], {
    cwd: backend,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}
