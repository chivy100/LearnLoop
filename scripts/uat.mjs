// Runs LearnLoop against the isolated UAT MySQL instance (127.0.0.1:3308) and refuses any other target.
// Usage: node scripts/uat.mjs <check|migrator-grants PROFILE|migrate|seed|backend [--mail-sink|--smtp]|frontend|run FILE>
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const backend = path.join(root, 'backend');
const uatHome = path.join(os.homedir(), 'LearnLoop-UAT');
const API_PORT = '3010';
const WEB_PORT = '5183';
const [command, ...rest] = process.argv.slice(2);
const backendImport = (file) => import(pathToFileURL(path.join(backend, file)).href);
const fail = (message) => {
  console.error(`UAT refused: ${message}`);
  process.exit(1);
};

async function migratorGrants(profileId) {
  const { loadMigrationPlan, loadMigrationProfileRegistry, getMigrationProfileManifestFile, resolveMigrationProfile } = await backendImport('src/db/migrator.js');
  const { collectMigrationPrivilegeRequirements, DEFAULT_MIGRATIONS_DIRECTORY: dir } = await backendImport('src/cli/migrate.js');
  const registry = await loadMigrationProfileRegistry(dir);
  const manifestFile = getMigrationProfileManifestFile(registry, profileId);
  const plan = await loadMigrationPlan(dir, { manifestFile });
  const manifestPlans = { [manifestFile]: plan };
  const base = registry.profiles.find((profile) => profile.id === profileId)?.baseProfile;
  if (base) {
    const file = getMigrationProfileManifestFile(registry, base.id);
    manifestPlans[file] ??= await loadMigrationPlan(dir, { manifestFile: file });
  }
  const { migrations } = resolveMigrationProfile(registry, profileId, plan, { manifestPlans }).plan;
  const needs = collectMigrationPrivilegeRequirements(migrations, 'learnloop_dev');
  const account = "'learnloop_migrator'@'localhost'";
  const lines = [`GRANT ${needs.database.join(', ')} ON learnloop_dev.* TO ${account};`];
  // CREATE lets MySQL accept a table grant before the table exists.
  for (const [table, privileges] of Object.entries(needs.tables)) {
    lines.push(`GRANT ${[...new Set([...privileges, 'CREATE'])].join(', ')} ON learnloop_dev.${table} TO ${account};`);
  }
  return lines.join('\n');
}

// Explicit opt-in only; without a flag the mail settings in uat.env apply.
function mailOverrides() {
  if (rest.includes('--mail-sink')) {
    return { MAIL_TRANSPORT_MODE: 'file_sink', MAIL_SINK_DIR: path.join(uatHome, 'mail-outbox'), PUBLIC_APP_URL: `http://127.0.0.1:${WEB_PORT}` };
  }
  if (rest.includes('--smtp')) {
    const file = path.join(uatHome, 'mail.env');
    if (!fs.existsSync(file)) fail(`${file} does not exist. Create it first.`);
    return { ...parseEnv(fs.readFileSync(file, 'utf8')), MAIL_TRANSPORT_MODE: 'smtp' };
  }
  return {};
}

function loadUatEnv() {
  const file = path.join(uatHome, 'uat.env');
  if (!fs.existsSync(file)) fail(`${file} does not exist. Run scripts/uat-provision.ps1 first.`);
  const values = parseEnv(fs.readFileSync(file, 'utf8'));
  if (values.MYSQL_HOST !== '127.0.0.1' || values.MYSQL_PORT !== '3308' || values.MYSQL_DATABASE !== 'learnloop_dev') {
    fail('uat.env must target 127.0.0.1:3308 / learnloop_dev.');
  }
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(MYSQL_|JWT_|LEARNLOOP_|SUPPORT_|APPROVER_)/.test(key)));
  return { ...inherited, ...values, ...mailOverrides(), LEARNLOOP_UAT: '1', HOST: '127.0.0.1', PORT: API_PORT, CORS_ALLOWED_ORIGINS: `http://127.0.0.1:${WEB_PORT}` };
}

export async function connectUat(env, user = env.MYSQL_USER, password = env.MYSQL_PASSWORD) {
  const require = createRequire(path.join(backend, 'package.json'));
  const mysql = (await import(pathToFileURL(require.resolve('mysql2/promise')).href)).default;
  const { createMysqlTlsConnectionOptions } = await backendImport('src/db/mysql-tls.js');
  const connection = await mysql.createConnection({
    ...createMysqlTlsConnectionOptions({ networkHost: env.MYSQL_HOST, port: 3308, caPath: env.MYSQL_SSL_CA, tlsServerName: env.MYSQL_TLS_SERVER_NAME }),
    user,
    password,
    database: 'learnloop_dev',
  });
  const [[identity]] = await connection.query('SELECT @@server_uuid AS uuid, @@port AS port, DATABASE() AS db');
  const expected = /server-uuid=(\S+)/.exec(fs.readFileSync(path.join(uatHome, 'data', 'auto.cnf'), 'utf8'))?.[1];
  if (identity.uuid !== expected || Number(identity.port) !== 3308 || identity.db !== 'learnloop_dev') {
    await connection.end();
    fail('the server answering on 3308 is not the provisioned UAT instance.');
  }
  return connection;
}

const node = (args, env, cwd = backend) => spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit' }).status ?? 1;

if (command === 'migrator-grants') {
  console.log(await migratorGrants(rest[0]));
} else {
  const env = loadUatEnv();
  if (command === 'migrate') {
    // Identity is proven with the migrator account before any DDL.
    await (await connectUat(env, env.MYSQL_MIGRATOR_USER, env.MYSQL_MIGRATOR_PASSWORD)).end();
    process.exit(node(['src/cli/migrate.js', '--profile', rest[0], '--database', 'learnloop_dev', '--apply', '--confirm-database', 'learnloop_dev'], env));
  }
  await (await connectUat(env)).end();
  if (command === 'check') console.log('UAT target verified: 127.0.0.1:3308 / learnloop_dev.');
  else if (command === 'seed') process.exit(node(['../db/seeds/demo/seed-demo.js', '--confirm-database', 'learnloop_dev'], env));
  // Naming the env file stops the server from also loading the developer's .env.
  else if (command === 'backend') spawn(process.execPath, [`--env-file=${path.join(uatHome, 'uat.env')}`, 'src/server.js'], { cwd: backend, env, stdio: 'inherit' });
  else if (command === 'frontend') {
    spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--configLoader', 'runner', '--mode', 'backend', '--port', WEB_PORT], {
      cwd: path.join(root, 'frontend'),
      env: { ...env, LEARNLOOP_API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` },
      stdio: 'inherit',
    });
  } else if (command === 'run') process.exit(node([path.resolve(rest[0]), ...rest.slice(1)], env, root));
  else fail(`unknown command "${command}".`);
}
