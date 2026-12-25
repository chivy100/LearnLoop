// A private MySQL instance for this project: own data directory, own port, own TLS certificate.
//
//   node scripts/local-mysql.mjs setup [--port 3306] [--dir <folder>]
//   node scripts/local-mysql.mjs start | stop | status
//   node scripts/local-mysql.mjs migrate | seed     (what `npm run migrate` and `npm run seed` use)
//
// It never connects to, changes or stops a MySQL server it did not create, and it never
// overwrites an existing .env file.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const envFile = path.join(root, 'backend', '.env');
const DATABASE = 'learnloop_dev';
const TLS_NAME = 'learnloop-db.local';
const WINDOWS = process.platform === 'win32';
const RESERVED_PORTS = [3307, 3308];

const fail = (message) => { console.error(`\n${message}`); process.exit(1); };
const secret = (bytes = 24) => randomBytes(bytes).toString('base64url');
const slashes = (value) => value.replaceAll('\\', '/');

const [command = 'status', ...rest] = process.argv.slice(2);
const option = (name) => { const at = rest.indexOf(`--${name}`); return at === -1 ? undefined : rest[at + 1]; };

function findTool(name, extraDirs, variable) {
  const file = WINDOWS ? `${name}.exe` : name;
  const dirs = [process.env[variable] && path.dirname(process.env[variable]), ...String(process.env.PATH ?? '').split(path.delimiter), ...extraDirs];
  const found = dirs.filter(Boolean).map((dir) => path.join(dir, file)).find((candidate) => existsSync(candidate));
  return found ?? null;
}

function tools() {
  const programs = process.env.ProgramFiles ?? 'C:\\Program Files';
  const mysqlDirs = WINDOWS
    ? ['8.4', '8.0'].map((version) => path.join(programs, 'MySQL', `MySQL Server ${version}`, 'bin'))
    : ['/usr/local/mysql/bin', '/opt/homebrew/opt/mysql@8.0/bin', '/usr/local/opt/mysql@8.0/bin', '/usr/sbin', '/usr/bin'];
  const opensslDirs = WINDOWS
    ? [path.join(programs, 'Git', 'mingw64', 'bin'), path.join(programs, 'Git', 'usr', 'bin')]
    : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];
  const mysqld = findTool('mysqld', mysqlDirs, 'MYSQLD_PATH');
  if (!mysqld) fail('MySQL Server 8.0 was not found. Install it, or set MYSQLD_PATH to the mysqld program.');
  const mysql = findTool('mysql', [path.dirname(mysqld), ...mysqlDirs], 'MYSQL_PATH');
  if (!mysql) fail('The mysql command-line client was not found next to mysqld.');
  const openssl = findTool('openssl', opensslDirs, 'OPENSSL_PATH');
  if (!openssl) fail('OpenSSL was not found. On Windows it comes with Git for Windows.');
  return { mysqld, mysql, openssl };
}

function run(program, args, { input, cwd, env, quiet = true } = {}) {
  const result = spawnSync(program, args, { cwd, env, input, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' });
  if (result.status !== 0) fail(`${path.basename(program)} failed:\n${String(result.stderr || result.error?.message || '').trim()}`);
  return String(result.stdout ?? '').trim();
}

const accepts = (port, host) => new Promise((resolve) => {
  const socket = net.connect({ port, host });
  const done = (value) => { socket.destroy(); resolve(value); };
  socket.setTimeout(1000, () => done(false));
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

async function portInUse(port) {
  if (await accepts(port, '127.0.0.1') || await accepts(port, '::1')) return true;
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(true));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)));
  });
}

/** The instance this checkout was set up with, read from backend/.env. */
function instance() {
  const text = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const value = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1]?.trim();
  const dir = value('LEARNLOOP_LOCAL_INSTANCE_DIR');
  const port = Number(value('MYSQL_PORT'));
  const uuid = value('LEARNLOOP_LOCAL_SERVER_UUID');
  if (!dir || !uuid || !existsSync(path.join(dir, 'my.cnf'))) {
    fail('No local instance is set up for this checkout. Run: npm run setup:local');
  }
  return { dir, port, uuid };
}

const rootArgs = (dir, port) => [
  `--defaults-extra-file=${path.join(dir, 'root.cnf')}`,
  '--protocol=TCP', '-h', '127.0.0.1', '-P', String(port), '-u', 'root',
  '--ssl-mode=VERIFY_CA', `--ssl-ca=${path.join(dir, 'ca.pem')}`,
  '--default-character-set=utf8mb4', '--batch', '--skip-column-names',
];
const sql = (mysql, dir, port, statements, database) => run(mysql, [...rootArgs(dir, port), ...(database ? [database] : [])], { input: statements });

async function startServer({ mysqld, mysql }, dir, port) {
  if (await portInUse(port)) {
    fail(`Port ${port} is already in use. Stop the program using it, or set up on another port: npm run setup:local -- --port 3316`);
  }
  // Started from its own folder: mysqld fails when its working directory has accented letters.
  const child = spawn(mysqld, [`--defaults-file=${path.join(dir, 'my.cnf')}`], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let attempt = 0; attempt < 90; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (await accepts(port, '127.0.0.1')) {
      const ping = spawnSync(mysql, [...rootArgs(dir, port), '-e', 'SELECT 1'], { stdio: 'ignore' });
      if (ping.status === 0) return;
    }
  }
  fail(`MySQL did not start. Read ${path.join(dir, 'mysqld.log')}`);
}

/** True only when the server answering on the port is the one this checkout created. */
function isOurs(mysql, { dir, port, uuid }) {
  const result = spawnSync(mysql, [...rootArgs(dir, port), '-e', 'SELECT @@server_uuid'], { encoding: 'utf8' });
  return result.status === 0 && result.stdout.trim() === uuid;
}

function createCertificates(openssl, dir) {
  const file = (name) => path.join(dir, name);
  run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825', '-subj', '/CN=learnloop-local-ca', '-keyout', file('ca-key.pem'), '-out', file('ca.pem')]);
  run(openssl, ['req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${TLS_NAME}`, '-keyout', file('server-key.pem'), '-out', file('server.csr')]);
  writeFileSync(file('san.ext'), `subjectAltName=DNS:${TLS_NAME}\n`);
  run(openssl, ['x509', '-req', '-in', file('server.csr'), '-CA', file('ca.pem'), '-CAkey', file('ca-key.pem'), '-CAcreateserial', '-days', '825', '-extfile', file('san.ext'), '-out', file('server-cert.pem')]);
}

function writeEnv(values) {
  let text = readFileSync(path.join(root, 'backend', '.env.example'), 'utf8');
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^(?:# )?${name}=.*$`, 'm');
    text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
  }
  writeFileSync(envFile, text, { flag: 'wx', mode: 0o600 });
}

async function setup() {
  const port = Number(option('port') ?? 3306);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail('--port must be a number from 1024 to 65535.');
  if (RESERVED_PORTS.includes(port)) fail(`Port ${port} is reserved for the maintainer's own databases. Choose another one.`);
  for (const file of [envFile, path.join(root, '.env')]) {
    if (existsSync(file)) fail(`${file} already exists, so nothing was changed. Move it away first if you really want a new local database.`);
  }
  if (!existsSync(path.join(root, 'backend', 'node_modules'))) fail('Run "npm install" first.');
  const found = tools();
  const dir = path.resolve(option('dir') ?? path.join(os.homedir(), '.learnloop', `mysql-${port}`));
  // MySQL and OpenSSL cannot reliably use paths with accented or other non-ASCII letters.
  if (!/^[\x20-\x7e]+$/.test(dir)) {
    fail(`The database folder has non-English letters:\n  ${dir}\nChoose a plain one, for example: npm run setup:local -- --port ${port} --dir ${WINDOWS ? 'C:\\learnloop-db' : '/var/tmp/learnloop-db'}`);
  }
  if (existsSync(dir)) fail(`${dir} already exists. Delete it yourself, or choose another folder with --dir.`);
  if (await portInUse(port)) {
    fail(`Port ${port} is already in use (perhaps another MySQL). Nothing was changed. Choose another one: npm run setup:local -- --port 3316`);
  }

  const data = path.join(dir, 'data');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  console.log(`1/6 Certificates in ${dir}`);
  createCertificates(found.openssl, dir);

  console.log('2/6 New MySQL data directory (about a minute)');
  run(found.mysqld, ['--no-defaults', '--initialize-insecure', `--datadir=${data}`, `--log-error=${path.join(dir, 'mysqld.log')}`]);
  writeFileSync(path.join(dir, 'my.cnf'), [
    '[mysqld]', `port=${port}`, 'bind-address=127.0.0.1', 'mysqlx=OFF',
    `datadir=${slashes(data)}`, `log-error=${slashes(path.join(dir, 'mysqld.log'))}`, `pid-file=${slashes(path.join(dir, 'mysqld.pid'))}`,
    `ssl_ca=${slashes(path.join(dir, 'ca.pem'))}`, `ssl_cert=${slashes(path.join(dir, 'server-cert.pem'))}`, `ssl_key=${slashes(path.join(dir, 'server-key.pem'))}`,
    ...(WINDOWS ? [] : [`socket=${slashes(path.join(dir, 'mysql.sock'))}`]), '',
  ].join('\n'));
  // The new server has an empty root password until the next statement replaces it.
  const rootPassword = secret();
  writeFileSync(path.join(dir, 'root.cnf'), '[client]\n', { mode: 0o600 });

  console.log(`3/6 Start on 127.0.0.1:${port} and create accounts`);
  await startServer(found, dir, port);
  const app = secret();
  const migrator = secret();
  sql(found.mysql, dir, port, `ALTER USER 'root'@'localhost' IDENTIFIED BY '${rootPassword}';`);
  writeFileSync(path.join(dir, 'root.cnf'), `[client]\npassword=${rootPassword}\n`);
  if (!WINDOWS) chmodSync(path.join(dir, 'root.cnf'), 0o600);
  sql(found.mysql, dir, port, [
    `CREATE DATABASE ${DATABASE} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`,
    `CREATE USER 'learnloop_app'@'localhost' IDENTIFIED BY '${app}' REQUIRE SSL;`,
    `CREATE USER 'learnloop_migrator'@'localhost' IDENTIFIED BY '${migrator}' REQUIRE SSL;`,
  ].join('\n'));
  const uuid = sql(found.mysql, dir, port, 'SELECT @@server_uuid;');

  const demoPassword = `demo-${secret(15)}`;
  writeEnv({
    MYSQL_PORT: port,
    MYSQL_PASSWORD: app,
    MYSQL_SSL_CA: slashes(path.join(dir, 'ca.pem')),
    MYSQL_TLS_SERVER_NAME: TLS_NAME,
    MYSQL_MIGRATOR_PASSWORD: migrator,
    LEARNLOOP_DEMO_SEED_PASSWORD: demoPassword,
    JWT_SIGNING_SECRET: secret(32),
    SUPPORT_SENDER_REF_KEY: secret(32),
    MAIL_TRANSPORT_MODE: 'mailpit',
    PUBLIC_APP_URL: 'http://127.0.0.1:5173',
    LEARNLOOP_LOCAL_SERVER_UUID: uuid,
    LEARNLOOP_LOCAL_INSTANCE_DIR: slashes(dir),
  });

  console.log('4/6 Migrations (each profile with only its own temporary rights)');
  applyMigrations(found.mysql, dir, port);

  console.log('5/6 Runtime rights');
  applyRuntimeRights(found.mysql, dir, port);

  console.log('6/6 Demo data');
  seedDemo();

  console.log(`
Done. MySQL is running on 127.0.0.1:${port}.
  Start the app:    npm run dev          then open http://127.0.0.1:5173
  Demo sign-in:     learner-a01@example.test
  Demo password:    the LEARNLOOP_DEMO_SEED_PASSWORD line in backend/.env
  Stop the database: npm run db:stop     Start it again: npm run db:start`);
}

/** The environment for child processes: settings come from backend/.env only, never from the shell. */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(MYSQL_|LEARNLOOP_|NODE_ENV$|APP_ENV$)/.test(name)));

function applyMigrations(mysql, dir, port) {
  const env = cleanEnv();
  const revoke = "REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'learnloop_migrator'@'localhost';";
  // The first profile refuses a ledger that already holds later versions, so skip it then.
  const ledger = sql(mysql, dir, port, `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '${DATABASE}' AND table_name = 'schema_migrations';`);
  const later = ledger === '1' && sql(mysql, dir, port, "SELECT COUNT(*) FROM schema_migrations WHERE version LIKE '010%';", DATABASE) === '1';
  try {
    for (const profile of later ? ['g6-domain'] : ['g5-foundation', 'g6-domain']) {
      const grants = run(process.execPath, ['scripts/uat.mjs', 'migrator-grants', profile], { cwd: root, env });
      sql(mysql, dir, port, `${revoke}\n${grants}`);
      run(process.execPath, ['--env-file=.env', 'src/cli/migrate.js', '--profile', profile, '--database', DATABASE, '--apply', '--confirm-database', DATABASE], { cwd: path.join(root, 'backend'), env });
    }
  } finally {
    sql(mysql, dir, port, revoke);
  }
}

function applyRuntimeRights(mysql, dir, port) {
  for (const file of ['03_app_grants.sql', '04_support_identity_boundary.sql']) {
    sql(mysql, dir, port, readFileSync(path.join(root, 'db', 'provision', file), 'utf8'), DATABASE);
  }
}

function seedDemo() {
  run(process.execPath, ['--env-file=backend/.env', 'db/seeds/demo/seed-demo.js', '--confirm-database', DATABASE], { cwd: root, env: cleanEnv() });
}

/**
 * `npm run migrate` and `npm run seed` without arguments act on this project's own database only,
 * proven by its server identity. Any other database needs the explicit flags.
 */
const hasLocalSettings = () => existsSync(envFile) && /^LEARNLOOP_LOCAL_INSTANCE_DIR=\S/m.test(readFileSync(envFile, 'utf8'));
const EXPLICIT_USAGE = `This checkout uses a database that the project did not create, so name it explicitly:
  npm run migrate -- --database <schema> --apply --confirm-database <schema>
  npm run seed -- --confirm-database learnloop_dev`;

async function ownInstance() {
  if (!hasLocalSettings()) fail(EXPLICIT_USAGE);
  await start();
  return { ...tools(), current: instance() };
}

async function migrate() {
  // A fresh clone has no settings yet: create the project database, which also migrates it.
  if (!existsSync(envFile) && !existsSync(path.join(root, '.env'))) return setup();
  const { mysql, current } = await ownInstance();
  applyMigrations(mysql, current.dir, current.port);
  applyRuntimeRights(mysql, current.dir, current.port);
  return console.log(`${DATABASE} is up to date.`);
}

async function seed() {
  await ownInstance();
  seedDemo();
  console.log('Demo data is in place.');
}

async function start() {
  const found = tools();
  const current = instance();
  if (isOurs(found.mysql, current)) return console.log(`Already running on 127.0.0.1:${current.port}.`);
  await startServer(found, current.dir, current.port);
  if (!isOurs(found.mysql, current)) fail('The server that answered is not the one created for this checkout.');
  return console.log(`MySQL is running on 127.0.0.1:${current.port}.`);
}

function stop() {
  const { mysql } = tools();
  const current = instance();
  if (!isOurs(mysql, current)) return console.log('The local instance is not running. Nothing was stopped.');
  sql(mysql, current.dir, current.port, 'SHUTDOWN;');
  return console.log('Stopped.');
}

function status() {
  const { mysql } = tools();
  const current = instance();
  console.log(`${isOurs(mysql, current) ? 'Running' : 'Not running'}: 127.0.0.1:${current.port}, files in ${current.dir}`);
}

/** Adds learnloop_test to the local instance so that the MySQL integration tests can run. */
async function testDatabase() {
  const { mysql } = tools();
  const current = instance();
  if (!isOurs(mysql, current)) fail('Start the local database first: npm run db:start');
  const testEnv = path.join(root, 'backend', '.env.test');
  if (existsSync(testEnv)) fail(`${testEnv} already exists, so nothing was changed.`);
  const { dir, port } = current;
  const DB = 'learnloop_test';
  const forTest = (text) => text.replaceAll(DATABASE, DB);
  let text = readFileSync(envFile, 'utf8');
  for (const [name, value] of Object.entries({ NODE_ENV: 'test', APP_ENV: 'test', MYSQL_DATABASE: DB, LEARNLOOP_MYSQL_INTEGRATION: '1', LEARNLOOP_MYSQL_INTEGRATION_CONFIRM: DB })) {
    const line = new RegExp(`^${name}=.*$`, 'm');
    text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
  }
  writeFileSync(testEnv, text, { flag: 'wx', mode: 0o600 });
  sql(mysql, dir, port, `CREATE DATABASE IF NOT EXISTS ${DB} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(MYSQL_|LEARNLOOP_|NODE_ENV$|APP_ENV$)/.test(name)));
  const revoke = "REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'learnloop_migrator'@'localhost';";
  for (const profile of ['g5-foundation', 'g6-domain']) {
    const grants = forTest(run(process.execPath, ['scripts/uat.mjs', 'migrator-grants', profile], { cwd: root, env }));
    sql(mysql, dir, port, `${revoke}\n${grants}`);
    run(process.execPath, ['--env-file=.env.test', 'src/cli/migrate.js', '--profile', profile, '--database', DB, '--apply', '--confirm-database', DB], { cwd: path.join(root, 'backend'), env });
  }
  sql(mysql, dir, port, revoke);
  for (const file of ['03_app_grants.sql', '04_support_identity_boundary.sql']) {
    sql(mysql, dir, port, forTest(readFileSync(path.join(root, 'db', 'provision', file), 'utf8')), DB);
  }
  // Test fixtures remove the rows they created; the development schema gets no such right.
  sql(mysql, dir, port, `GRANT SELECT, DELETE ON ${DB}.* TO 'learnloop_app'@'localhost';`);
  console.log('learnloop_test is ready. Run the tests with: npm run test:mysql');
}

/** Dump tool shipped beside the mysql client. */
function dumpTool(mysql) {
  const file = path.join(path.dirname(mysql), WINDOWS ? 'mysqldump.exe' : 'mysqldump');
  if (!existsSync(file)) fail('mysqldump was not found next to the mysql client.');
  return file;
}

/** Writes the whole application schema, with triggers and routines, to one file outside the repository. */
function backup() {
  const { mysql } = tools();
  const current = instance();
  if (!isOurs(mysql, current)) fail('Start the local database first: npm run db:start');
  const folder = path.join(current.dir, 'backups');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, `${DATABASE}-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`);
  const connection = rootArgs(current.dir, current.port).filter((arg) => !['--batch', '--skip-column-names'].includes(arg));
  run(dumpTool(mysql), [...connection, '--single-transaction', '--triggers', '--routines', '--hex-blob', '--set-gtid-purged=OFF', `--result-file=${file}`, DATABASE]);
  console.log(`Backup written: ${file}\nIt contains personal data: keep it private.`);
}

/** Replaces the schema with the content of a backup. Destructive, so the schema name must be typed. */
function restore() {
  const { mysql } = tools();
  const current = instance();
  if (!isOurs(mysql, current)) fail('Start the local database first: npm run db:start');
  const file = option('file');
  if (!file || !existsSync(file)) fail('Choose a backup file: npm run db:restore -- --file <path> --confirm-database learnloop_dev');
  if (option('confirm-database') !== DATABASE) {
    fail(`Restoring deletes everything now in ${DATABASE}. Stop the app, then add: --confirm-database ${DATABASE}`);
  }
  const content = readFileSync(file, 'utf8');
  if (!content.includes('CREATE TABLE `schema_migrations`')) fail('This file is not a complete LearnLoop backup. Nothing was changed.');
  sql(mysql, current.dir, current.port, `DROP DATABASE IF EXISTS ${DATABASE}; CREATE DATABASE ${DATABASE} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
  sql(mysql, current.dir, current.port, content, DATABASE);
  console.log(`Restored ${DATABASE} from ${file}`);
}

const commands = { setup, start, stop, status, migrate, seed, backup, restore, 'test-db': testDatabase };
if (!commands[command]) fail('Usage: node scripts/local-mysql.mjs setup|start|stop|status|migrate|seed|backup|restore|test-db [--port N] [--dir folder]');
await commands[command]();
