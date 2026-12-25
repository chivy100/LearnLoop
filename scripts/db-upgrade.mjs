/**
 * Upgrades an existing local LearnLoop database without losing data. Needs a MySQL administrator,
 * because the application accounts can neither read every table nor change the schema.
 *
 *   node scripts/db-upgrade.mjs backup --env <file> [--out <folder>]
 *   node scripts/db-upgrade.mjs restore --env <file> --dump <file.sql>     (only into a disposable server)
 *   node scripts/db-upgrade.mjs apply --env <file> [--out <folder>]
 *   node scripts/db-upgrade.mjs check --env <file>                          (read only: version and schema fingerprint)
 *
 * --env is the settings file of the database (host, port, TLS and the migrator account).
 * The administrator is `--admin-user` (default root); the password is asked for and never stored,
 * or comes from `--admin-defaults-file` (a MySQL option file).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = 'learnloop_dev';
const MIGRATOR = "'learnloop_migrator'@'localhost'";
const PROFILE = 'g6-domain';

function stop(message) {
  console.error(`Stopped: ${message}`);
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
const option = (name, fallback) => {
  const index = rest.indexOf(name);
  return index >= 0 ? rest[index + 1] : fallback;
};
if (!['backup', 'restore', 'apply', 'check'].includes(command)) stop('use backup, restore, apply or check');
const envFile = option('--env') ?? stop('--env is required');
const env = parseEnv(readFileSync(envFile, 'utf8'));
if (env.MYSQL_DATABASE !== SCHEMA) stop(`this script only handles ${SCHEMA}`);
if (!['127.0.0.1', 'localhost'].includes(env.MYSQL_HOST)) stop('this script only handles a database on this computer');
const port = env.MYSQL_PORT;
const outDir = option('--out', path.join(os.homedir(), 'learnloop-backup'));
const adminDefaults = option('--admin-defaults-file');
const adminUser = option('--admin-user', 'root');

function askHidden(question) {
  if (!process.stdin.isTTY) stop('run this in a terminal, or give --admin-defaults-file');
  process.stdout.write(question);
  return new Promise((resolve) => {
    let typed = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(typed);
        }
        if (char === '\u0003') stop('cancelled');
        typed = char === '\b' || char === '\u007f' ? typed.slice(0, -1) : typed + char;
      }
    };
    process.stdin.on('data', onData);
  });
}

function findTool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates = [process.env.MYSQL_BIN && path.join(process.env.MYSQL_BIN, exe), `C:/Program Files/MySQL/MySQL Server 8.0/bin/${exe}`, `C:/Program Files/MySQL/MySQL Server 8.4/bin/${exe}`];
  return candidates.find((file) => file && existsSync(file)) ?? exe;
}

const password = adminDefaults ? undefined : await askHidden(`Password of the MySQL administrator '${adminUser}' on port ${port}: `);
const adminArgs = [
  ...(adminDefaults ? [`--defaults-extra-file=${adminDefaults}`] : []),
  `--user=${adminUser}`, '--protocol=TCP', `--host=${env.MYSQL_HOST}`, `--port=${port}`, '--default-character-set=utf8mb4',
];
const adminEnv = password === undefined ? process.env : { ...process.env, MYSQL_PWD: password };

function mysql(sql, database = SCHEMA) {
  const result = spawnSync(findTool('mysql'), [...adminArgs, '--batch', '--raw', '--skip-column-names', ...(database ? [database] : [])], { input: sql, env: adminEnv, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) stop(`MySQL refused: ${String(result.stderr).trim().slice(0, 400)}`);
  return result.stdout.replace(/\r/g, '').trimEnd();
}
const lines = (text) => (text ? text.split('\n') : []);

/** Row count and checksum per table, over the columns that exist now, so it can be compared later. */
function snapshot(columnsBefore) {
  const columns = columnsBefore ?? Object.fromEntries(lines(mysql(
    `SELECT c.TABLE_NAME, GROUP_CONCAT(c.COLUMN_NAME ORDER BY c.ORDINAL_POSITION) FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
      WHERE c.TABLE_SCHEMA = '${SCHEMA}' GROUP BY c.TABLE_NAME;`,
  )).map((line) => { const [table, list] = line.split('\t'); return [table, list.split(',')]; }));
  const tables = {};
  for (const [table, list] of Object.entries(columns).sort()) {
    const values = list.map((column) => `IFNULL(HEX(CAST(\`${column}\` AS BINARY)), '-')`).join(', ');
    const [rows, checksum] = mysql(`SELECT COUNT(*), COALESCE(BIT_XOR(CRC32(CONCAT_WS(',', ${values}))), 0) FROM \`${table}\`;`).split('\t');
    tables[table] = { rows: Number(rows), checksum };
  }
  return { columns, tables };
}

function schemaDigest() {
  return mysql(`SELECT CONCAT_WS('|', TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, IFNULL(COLUMN_DEFAULT, ''), IFNULL(COLLATION_NAME, '')) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${SCHEMA}'
    UNION ALL SELECT CONCAT_WS('|', 'key', TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, IFNULL(REFERENCED_TABLE_NAME, '')) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${SCHEMA}'
    UNION ALL SELECT CONCAT_WS('|', 'index', TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${SCHEMA}' ORDER BY 1;`);
}

const versions = () => lines(mysql('SELECT version FROM schema_migrations ORDER BY version;'));
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');

function backup() {
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${SCHEMA}-${port}-${stamp()}.sql`);
  if (existsSync(file)) stop(`${file} already exists`);
  const target = openSync(file, 'wx');
  const result = spawnSync(findTool('mysqldump'), [
    ...adminArgs.filter((arg) => !arg.startsWith('--default-character-set')), '--default-character-set=utf8mb4',
    '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--no-tablespaces', '--set-gtid-purged=OFF', SCHEMA,
  ], { env: adminEnv, stdio: ['ignore', target, 'pipe'], encoding: 'utf8' });
  closeSync(target);
  if (result.status !== 0) stop(`the backup failed: ${String(result.stderr).trim().slice(0, 400)}`);
  const dump = readFileSync(file);
  if (!dump.subarray(-200).toString('utf8').includes('Dump completed')) stop('the backup file is incomplete');
  const record = { file, bytes: dump.length, sha256: createHash('sha256').update(dump).digest('hex'), versions: versions(), ...snapshot() };
  writeFileSync(`${file}.json`, JSON.stringify(record, null, 2));
  console.log(`Backup: ${file}\n  ${record.bytes} bytes, sha256 ${record.sha256}\n  ${Object.keys(record.tables).length} tables, at ${record.versions.at(-1)}`);
  return record;
}

if (command === 'check') {
  const tables = mysql(`SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${SCHEMA}' AND TABLE_TYPE = 'BASE TABLE';`);
  console.log(JSON.stringify({ port: Number(port), version: versions().at(-1), migrations: versions().length, tables: Number(tables), schemaSha256: createHash('sha256').update(schemaDigest()).digest('hex') }));
} else if (command === 'backup') {
  backup();
} else if (command === 'restore') {
  const dump = option('--dump') ?? stop('--dump is required');
  const record = JSON.parse(readFileSync(`${dump}.json`, 'utf8'));
  const content = readFileSync(dump);
  if (createHash('sha256').update(content).digest('hex') !== record.sha256) stop('the backup file does not match its recorded checksum');
  if (['3307', '3308'].includes(String(port))) stop(`port ${port} holds data that must not be replaced; restore into a disposable server`);
  mysql(`DROP DATABASE IF EXISTS ${SCHEMA}; CREATE DATABASE ${SCHEMA} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`, null);
  mysql(content.toString('utf8'));
  const after = snapshot(record.columns);
  const different = Object.keys(record.tables).filter((table) => JSON.stringify(record.tables[table]) !== JSON.stringify(after.tables[table]));
  if (different.length) stop(`the restored data differs in: ${different.join(', ')}`);
  console.log(`Restored and verified: ${Object.keys(record.tables).length} tables, every row count and checksum matches the backup.`);
} else {
  if (!env.MYSQL_MIGRATOR_PASSWORD) stop('the settings file has no MYSQL_MIGRATOR_PASSWORD');
  const before = backup();
  const grantsBefore = lines(mysql(`SHOW GRANTS FOR ${MIGRATOR};`, null));
  const planner = spawnSync(process.execPath, ['scripts/uat.mjs', 'migrator-grants', PROFILE], { cwd: root, encoding: 'utf8' });
  if (planner.status !== 0) stop('could not work out the temporary migration rights');
  const revoke = `REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${MIGRATOR};`;
  const restoreGrants = () => mysql(`${revoke}\n${grantsBefore.map((line) => `${line};`).join('\n')}`, null);
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(MYSQL_|LEARNLOOP_|NODE_ENV$|APP_ENV$)/.test(name)));
  let migration;
  try {
    mysql(planner.stdout, null);
    migration = spawnSync(process.execPath, [`--env-file=${path.resolve(envFile)}`, 'src/cli/migrate.js', '--profile', PROFILE, '--database', SCHEMA, '--apply', '--confirm-database', SCHEMA], { cwd: path.join(root, 'backend'), env: childEnv, encoding: 'utf8' });
  } finally {
    restoreGrants();
  }
  if (migration.status !== 0) stop(`the migration failed; the backup above is the state before it.\n${(migration.stdout + migration.stderr).slice(-800)}`);
  // Runtime rights: additive GRANT and REVOKE statements that can run again.
  for (const file of ['03_app_grants.sql', '04_support_identity_boundary.sql']) {
    mysql(readFileSync(path.join(root, 'db', 'provision', file), 'utf8'));
  }
  const after = snapshot(before.columns);
  const changed = Object.keys(before.tables).filter((table) => table !== 'schema_migrations' && JSON.stringify(before.tables[table]) !== JSON.stringify(after.tables[table]));
  const audit = mysql(readFileSync(path.join(root, 'db', 'maintenance', 'role-data-audit.sql'), 'utf8'));
  const report = {
    port: Number(port),
    finishedAt: new Date().toISOString(),
    backup: { file: before.file, sha256: before.sha256 },
    versionBefore: before.versions.at(-1),
    versionAfter: versions().at(-1),
    tablesBefore: Object.keys(before.tables).length,
    tablesAfter: Number(mysql(`SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${SCHEMA}' AND TABLE_TYPE = 'BASE TABLE';`)),
    existingTablesWithChangedData: changed,
    rowsBefore: Object.values(before.tables).reduce((sum, table) => sum + table.rows, 0),
    rowsAfterInThoseTables: Object.values(after.tables).reduce((sum, table) => sum + table.rows, 0),
    schemaSha256: createHash('sha256').update(schemaDigest()).digest('hex'),
  };
  const base = before.file.replace(/\.sql$/, '');
  writeFileSync(`${base}.upgrade.json`, JSON.stringify(report, null, 2));
  writeFileSync(`${base}.role-audit.txt`, audit);
  console.log(JSON.stringify(report, null, 2));
  console.log(`Role data audit (read only, review it): ${base}.role-audit.txt`);
}
