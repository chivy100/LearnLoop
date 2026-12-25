// Root `npm run seed`. Without arguments it seeds the project's own local database;
// any other database needs `-- --confirm-database <schema>`.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const [script, cwd, forwarded] = args.length === 0
  ? ['local-mysql.mjs', '../', ['seed']]
  : ['../db/seeds/demo/seed-demo.js', '../backend/', args];
const env = args.length === 0 ? [] : ['--env-file-if-exists=.env', '--env-file-if-exists=../.env'];
const at = (relative) => fileURLToPath(new URL(relative, import.meta.url));
process.exit(spawnSync(process.execPath, [...env, at(script), ...forwarded], { cwd: at(cwd), stdio: 'inherit' }).status ?? 1);
