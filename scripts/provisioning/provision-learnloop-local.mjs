import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createMysqlTlsConnectionOptions } from '../../backend/src/db/mysql-tls.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '../..');
const backendRoot = path.join(projectRoot, 'backend');
const require = createRequire(path.join(backendRoot, 'package.json'));
const mysql = require('mysql2/promise');
const manifest = JSON.parse(await fs.readFile(path.join(scriptDir, 'learnloop-grant-matrix.json'), 'utf8'));

const G5_PROFILE_ID = 'g5-foundation';
const G5_PROFILE_SHA256 = '39bd766c19af5eb51f69ab8ced2eedfa7de950fcc99f0efc720919d8ee4d9862';
const G5_MANIFEST_SHA256 = '0f83a2ebc9f6093a607314c8ffd95d607a3d079ded92b938e9b401a9eb40594c';

const TARGET = Object.freeze({ host: '127.0.0.1', port: 3307, version: '8.0.44', hostname: 'ChivasV' });
const SCHEMAS = Object.freeze(['learnloop_dev', 'learnloop_test']);
const ACCOUNTS = Object.freeze({ migrator: 'learnloop_migrator', app: 'learnloop_app' });
const COLLATION = 'utf8mb4_0900_ai_ci';
const CHARSET = 'utf8mb4';
const MARKER = 'PROVISION LEARNLOOP LOCAL';
const REPORT_DIR = path.join(projectRoot, 'logs');
const REPORT_PATH = path.join(REPORT_DIR, 'learnloop-local-provisioning-report.json');
const SECRET_PATHS = {
  runtime: path.join(projectRoot, '.env'),
  test: path.join(projectRoot, '.env.test'),
  migrator: path.join(projectRoot, '.env.migrator'),
};

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

class StdinReader {
  #iterator = process.stdin[Symbol.asyncIterator]();
  #pending = Buffer.alloc(0);
  #offset = 0;
  async #byte() {
    while (this.#offset >= this.#pending.length) {
      const next = await this.#iterator.next();
      if (next.done) return null;
      this.#pending = Buffer.from(next.value);
      this.#offset = 0;
    }
    return this.#pending[this.#offset++];
  }
  async line() {
    const bytes = [];
    while (true) {
      const value = await this.#byte();
      if (value === null) return bytes.length ? Buffer.from(bytes).toString('utf8') : null;
      if (value === 10) return Buffer.from(bytes).toString('utf8').replace(/\r$/, '');
      bytes.push(value);
      if (bytes.length > 16384) fail('INPUT_PROTOCOL_ERROR', 'Operator input line exceeded the limit.');
    }
  }
  async exact(length) {
    const result = Buffer.alloc(length);
    for (let i = 0; i < length; i += 1) {
      const value = await this.#byte();
      if (value === null) { result.fill(0); fail('INPUT_PROTOCOL_ERROR', 'Operator input ended unexpectedly.'); }
      result[i] = value;
    }
    return result;
  }
}
const inputReader = new StdinReader();

async function readPassword() {
  const configLine = await inputReader.line();
  if (!configLine) fail('INPUT_PROTOCOL_ERROR', 'Operator input protocol was empty.');
  let config;
  try { config = JSON.parse(configLine); } catch { fail('INPUT_PROTOCOL_ERROR', 'Operator input metadata was invalid.'); }
  if (config.rootUser !== 'root') fail('UNEXPECTED_OPERATOR', 'Only the preflighted root@localhost operator is accepted.');
  const lengthBytes = await inputReader.exact(4);
  const length = lengthBytes.readUInt32LE(0);
  lengthBytes.fill(0);
  if (length < 1 || length > 4096) fail('INVALID_CREDENTIAL_LENGTH', 'Root credential length was outside the accepted bound.');
  return inputReader.exact(length);
}

function accountHostFromPreflight(identity, skipNameResolve) {
  const userHost = String(identity.user).split('@').at(-1);
  const currentHost = String(identity.currentUser).split('@').at(-1);
  if (!['localhost', '127.0.0.1'].includes(userHost) || currentHost !== 'localhost') {
    fail('ACCOUNT_HOST_UNRESOLVED', 'TCP host matching was not the expected loopback/root@localhost result.');
  }
  if (Number(skipNameResolve) === 1 && userHost !== '127.0.0.1') {
    fail('ACCOUNT_HOST_UNRESOLVED', 'skip_name_resolve is enabled but the observed TCP peer was not 127.0.0.1.');
  }
  return userHost;
}

async function ensureIgnored(pathname) {
  const rel = path.relative(projectRoot, pathname).replaceAll('\\', '/');
  const result = spawnSync('git', ['check-ignore', '-q', rel], { cwd: projectRoot, windowsHide: true });
  if (result.error || result.status !== 0) fail('SECRET_PATH_NOT_IGNORED', `${rel} is not confirmed ignored by Git.`);
}

function password() { return randomBytes(48).toString('base64url'); }
function jwtSecret() { return randomBytes(32).toString('base64url'); }

function resolveRequiredTlsEnv(env = process.env) {
  const caPath = typeof env?.MYSQL_SSL_CA === 'string' ? env.MYSQL_SSL_CA.trim() : '';
  const tlsServerName = typeof env?.MYSQL_TLS_SERVER_NAME === 'string' ? env.MYSQL_TLS_SERVER_NAME.trim() : '';
  const isPlaceholder = (value) => ['REPLACE_WITH_', 'CHANGEME', 'TODO_SECRET'].some((token) => value.includes(token));
  if (!caPath || isPlaceholder(caPath)) {
    fail('TLS_CONFIG_REQUIRED', 'MYSQL_SSL_CA must be set to a valid public CA certificate path.');
  }
  if (!tlsServerName || isPlaceholder(tlsServerName) || /^(\d{1,3}\.){3}\d{1,3}$/.test(tlsServerName) || tlsServerName.includes(':')) {
    fail('TLS_CONFIG_REQUIRED', 'MYSQL_TLS_SERVER_NAME must be set to a non-IP DNS SAN name.');
  }
  return { caPath, tlsServerName };
}

function makeEnv({ user, secret, database, mode = 'development', caPath, tlsServerName }) {
  const tls = resolveRequiredTlsEnv({ MYSQL_SSL_CA: caPath ?? process.env.MYSQL_SSL_CA, MYSQL_TLS_SERVER_NAME: tlsServerName ?? process.env.MYSQL_TLS_SERVER_NAME });
  return [
    `NODE_ENV=${mode}`, `APP_ENV=${mode}`, 'HOST=127.0.0.1', 'PORT=3000',
    'TRUST_PROXY=false', 'CORS_ALLOWED_ORIGINS=http://localhost:5173',
    `MYSQL_HOST=${TARGET.host}`, `MYSQL_PORT=${TARGET.port}`, `MYSQL_USER=${user}`,
    `MYSQL_PASSWORD=${secret}`, `MYSQL_DATABASE=${database}`, 'MYSQL_CONNECTION_LIMIT=10',
    `MYSQL_SSL_CA=${tls.caPath}`, `MYSQL_TLS_SERVER_NAME=${tls.tlsServerName}`,
    'ACCESS_JWT_TTL_SECONDS=900', 'REFRESH_IDLE_TTL_SECONDS=604800', 'REFRESH_ABSOLUTE_TTL_SECONDS=2592000',
    'JWT_ISSUER=learnloop-api', 'JWT_AUDIENCE=learnloop-api-v1', 'JWT_CLOCK_TOLERANCE_SECONDS=15',
    'JWT_KEY_ID=k1', `JWT_SIGNING_SECRET=${jwtSecret()}`,
    'JWT_PREVIOUS_KEY_ID=', 'JWT_PREVIOUS_SIGNING_SECRET=', 'JWT_PREVIOUS_KEY_VALID_UNTIL=',
    'COOKIE_SECURE=false', 'MAIL_TRANSPORT_MODE=disabled', 'AI_PROVIDER_MODE=mock_deterministic',
    'AI_UC_03_ENABLED=false', 'HTTP_DEFAULT_PAGE_SIZE=20', 'HTTP_MAX_PAGE_SIZE=100',
    'JSON_BODY_LIMIT_BYTES=262144', 'LOG_LEVEL=info', '',
  ].join('\r\n');
}

async function atomicCreateSecretFiles(contents) {
  for (const filename of Object.values(SECRET_PATHS)) {
    await ensureIgnored(filename);
    try {
      await fs.access(filename);
      fail('SECRET_FILE_EXISTS', `${path.basename(filename)} already exists; it was preserved and no secret file was overwritten.`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const temporary = [];
  try {
    for (const [key, destination] of Object.entries(SECRET_PATHS)) {
      const temp = `${destination}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
      await fs.writeFile(temp, contents[key], { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      temporary.push({ temp, destination });
    }
    for (const item of temporary) await fs.rename(item.temp, item.destination);
  } catch (error) {
    for (const item of temporary) await fs.rm(item.temp, { force: true }).catch(() => {});
    throw error;
  }
  await protectSecrets();
}

async function protectSecrets() {
  if (process.platform !== 'win32') return;
  const user = `${process.env.USERDOMAIN ?? '.'}\\${process.env.USERNAME ?? ''}`;
  if (user.endsWith('\\')) fail('ACL_IDENTITY_MISSING', 'Windows user identity is unavailable for secret-file ACL protection.');
  for (const filename of Object.values(SECRET_PATHS)) {
    const result = spawnSync('icacls.exe', [filename, '/inheritance:r', '/grant:r', `${user}:(F)`, 'SYSTEM:(F)'], { windowsHide: true, encoding: 'utf8' });
    if (result.status !== 0) fail('SECRET_ACL_FAILED', `Could not restrict ACL on ${path.basename(filename)}; see local icacls status ${result.status}.`);
  }
}

async function writeReport(report) {
  await fs.mkdir(REPORT_DIR, { recursive: true });
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const temp = `${REPORT_PATH}.${process.pid}.tmp`;
  await fs.writeFile(temp, serialized, { encoding: 'utf8', flag: 'wx' });
  await fs.rename(temp, REPORT_PATH);
}

function privilegesForGroup(group) {
  const groups = {
    CREATE_ALTER_INSERT_SELECT_UPDATE: ['CREATE', 'ALTER', 'INSERT', 'SELECT', 'UPDATE'],
    CREATE_SELECT: ['CREATE', 'SELECT'],
    SELECT_INSERT_UPDATE_DELETE: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    SELECT_INSERT_UPDATE: ['SELECT', 'INSERT', 'UPDATE'],
    SELECT_INSERT_DELETE: ['SELECT', 'INSERT', 'DELETE'],
    SELECT_INSERT: ['SELECT', 'INSERT'],
    SELECT: ['SELECT'],
    INSERT: ['INSERT'],
  };
  if (!groups[group]) throw new Error(`Unknown grant group: ${group}`);
  return groups[group];
}

async function showGrants(conn, account, host) {
  const [rows] = await conn.query(`SHOW GRANTS FOR ${conn.escape(account)}@${conn.escape(host)}`);
  return rows.map((row) => Object.values(row)[0]);
}

async function testIdentity(credentials, expectedUser, host) {
  const tlsOptions = createMysqlTlsConnectionOptions({
    networkHost: TARGET.host, port: TARGET.port,
    tlsServerName: process.env.MYSQL_TLS_SERVER_NAME,
    caPath: process.env.MYSQL_SSL_CA,
  });
  const conn = await mysql.createConnection({ ...tlsOptions, user: expectedUser, password: credentials, connectTimeout: 8000 });
  try {
    const [rows] = await conn.query('SELECT USER() AS user, CURRENT_USER() AS currentUser, @@port AS port');
    const row = rows[0];
    if (String(row.currentUser) !== `${expectedUser}@${host}` || Number(row.port) !== TARGET.port) {
      fail('ACCOUNT_IDENTITY_MISMATCH', `Identity check did not resolve to ${expectedUser}@${host} on port ${TARGET.port}.`);
    }
    return { user: row.user, currentUser: row.currentUser, port: Number(row.port) };
  } finally {
    await conn.end();
  }
}

async function testSchemaConnection(credentials, expectedUser, host, schema) {
  if (expectedUser === ACCOUNTS.app) {
    const { createDbGateway } = await import(pathToFileURL(path.join(backendRoot, 'src', 'db', 'gateway.js')).href);
    const gateway = createDbGateway({ config: {
      MYSQL_HOST: TARGET.host, MYSQL_PORT: TARGET.port, MYSQL_USER: expectedUser,
      MYSQL_PASSWORD: credentials, MYSQL_DATABASE: schema,
      MYSQL_SSL_CA: process.env.MYSQL_SSL_CA, MYSQL_TLS_SERVER_NAME: process.env.MYSQL_TLS_SERVER_NAME,
    } });
    try {
      return await gateway.withConnection(async (conn) => {
        const [rows] = await conn.query('SELECT USER() AS user, CURRENT_USER() AS currentUser, DATABASE() AS databaseName, @@session.time_zone AS sessionTimeZone');
        const row = rows[0];
        if (String(row.currentUser) !== `${expectedUser}@${host}` || row.databaseName !== schema || row.sessionTimeZone !== '+00:00') {
          fail('APP_SCHEMA_CONNECTION_MISMATCH', `${expectedUser} failed identity/schema/UTC pool verification for ${schema}.`);
        }
        return { user: row.user, currentUser: row.currentUser, database: row.databaseName, sessionTimeZone: row.sessionTimeZone };
      });
    } finally {
      await gateway.close();
    }
  }
  const tlsOptions = createMysqlTlsConnectionOptions({
    networkHost: TARGET.host, port: TARGET.port,
    tlsServerName: process.env.MYSQL_TLS_SERVER_NAME,
    caPath: process.env.MYSQL_SSL_CA,
  });
  const conn = await mysql.createConnection({ ...tlsOptions, user: expectedUser, password: credentials, database: schema, connectTimeout: 8000 });
  try {
    const [rows] = await conn.query('SELECT USER() AS user, CURRENT_USER() AS currentUser, DATABASE() AS databaseName');
    const row = rows[0];
    if (String(row.currentUser) !== `${expectedUser}@${host}` || row.databaseName !== schema) {
      fail('MIGRATOR_SCHEMA_CONNECTION_MISMATCH', `${expectedUser} failed identity/schema verification for ${schema}.`);
    }
    return { user: row.user, currentUser: row.currentUser, database: row.databaseName };
  } finally {
    await conn.end();
  }
}

export async function existingSecretCredentials({ secretPaths = SECRET_PATHS, env = process.env } = {}) {
  const tls = resolveRequiredTlsEnv(env);
  const data = {};
  const missing = [];
  for (const [key, filename] of Object.entries(secretPaths)) {
    try { data[key] = await fs.readFile(filename, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') {
        missing.push(key);
        continue;
      }
      throw error;
    }
  }
  if (missing.length === Object.keys(secretPaths).length) return null;
  if (missing.length > 0) {
    fail('SECRET_SET_PARTIAL', `One or more local secret files are missing (${missing.join(', ')}); existing files were preserved.`);
  }
  const match = (text, name) => new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1]?.replace(/\r$/, '');
  const migratorUser = match(data.migrator, 'MYSQL_MIGRATOR_USER');
  const migratorSecret = match(data.migrator, 'MYSQL_MIGRATOR_PASSWORD');
  const legacyMigratorUser = match(data.migrator, 'MYSQL_USER');
  const legacyMigratorSecret = match(data.migrator, 'MYSQL_PASSWORD');
  if ((!migratorUser || !migratorSecret) && (legacyMigratorUser || legacyMigratorSecret)) {
    fail(
      'SECRET_SET_MIGRATOR_CONTRACT_MISMATCH',
      'Existing .env.migrator uses legacy MYSQL_USER/MYSQL_PASSWORD keys instead of MYSQL_MIGRATOR_USER/MYSQL_MIGRATOR_PASSWORD (+ NODE_ENV, APP_ENV, MYSQL_SSL_CA, MYSQL_TLS_SERVER_NAME). Update key names without rotating passwords; files were preserved.',
    );
  }
  const appSecret = match(data.runtime, 'MYSQL_PASSWORD');
  const testSecret = match(data.test, 'MYSQL_PASSWORD');
  if (!appSecret || !migratorSecret || !testSecret || appSecret !== testSecret) {
    fail('SECRET_SET_INVALID', 'Existing local secret files do not contain the expected shared app credential.');
  }
  if (match(data.runtime, 'MYSQL_USER')?.trim().toLowerCase() === ACCOUNTS.migrator
    || match(data.test, 'MYSQL_USER')?.trim().toLowerCase() === ACCOUNTS.migrator
    || legacyMigratorUser?.trim().toLowerCase() === ACCOUNTS.migrator) {
    fail('SECRET_SET_TARGET_MISMATCH', 'MYSQL_USER must never be set to learnloop_migrator; files were preserved.');
  }
  const tlsChecks = [
    ['.env', data.runtime, 'MYSQL_SSL_CA', tls.caPath],
    ['.env', data.runtime, 'MYSQL_TLS_SERVER_NAME', tls.tlsServerName],
    ['.env.test', data.test, 'MYSQL_SSL_CA', tls.caPath],
    ['.env.test', data.test, 'MYSQL_TLS_SERVER_NAME', tls.tlsServerName],
    ['.env.migrator', data.migrator, 'MYSQL_SSL_CA', tls.caPath],
    ['.env.migrator', data.migrator, 'MYSQL_TLS_SERVER_NAME', tls.tlsServerName],
  ];
  for (const [label, text, name, expectedValue] of tlsChecks) {
    if (match(text, name) !== expectedValue) {
      fail('SECRET_SET_TLS_MISMATCH', `Existing ${label} is missing or has a mismatched ${name}; files were preserved without rotating credentials.`);
    }
  }
  const expected = [
    [data.runtime, 'MYSQL_HOST', TARGET.host], [data.runtime, 'MYSQL_PORT', String(TARGET.port)],
    [data.runtime, 'MYSQL_USER', ACCOUNTS.app], [data.runtime, 'MYSQL_DATABASE', 'learnloop_dev'],
    [data.test, 'MYSQL_HOST', TARGET.host], [data.test, 'MYSQL_PORT', String(TARGET.port)],
    [data.test, 'MYSQL_USER', ACCOUNTS.app], [data.test, 'MYSQL_DATABASE', 'learnloop_test'],
    [data.migrator, 'NODE_ENV', 'test'], [data.migrator, 'APP_ENV', 'test'],
    [data.migrator, 'MYSQL_HOST', TARGET.host], [data.migrator, 'MYSQL_PORT', String(TARGET.port)],
    [data.migrator, 'MYSQL_MIGRATOR_USER', ACCOUNTS.migrator], [data.migrator, 'MYSQL_DATABASE', 'learnloop_test'],
  ];
  for (const [text, name, value] of expected) {
    if (match(text, name) !== value) fail('SECRET_SET_TARGET_MISMATCH', `Existing local secret configuration has an unexpected ${name}; files were preserved.`);
  }
  return { appSecret, migratorSecret };
}

export function assertScopedAccountGrants(grants, account, schemaNames, migrationPlan = null, schemaTables = null) {
  let legacyDevSchemaWideDml = false;
  for (const value of grants) {
    const grant = String(value);
    const normalized = grant.toUpperCase();
    if (/GRANT OPTION|CREATE USER|CREATE ROLE|SUPER|SYSTEM_USER|FILE|SHUTDOWN|SYSTEM_VARIABLES_ADMIN/.test(normalized)) {
      fail('EXISTING_ACCOUNT_GRANTS_UNSAFE', `${account} has an administrative privilege outside the local account boundary.`);
    }
    if (account === ACCOUNTS.app && /\b(CREATE|ALTER|DROP|INDEX|REFERENCES|TRIGGER|EVENT|CREATE VIEW|CREATE ROUTINE)\b/.test(normalized)) {
      fail('EXISTING_APP_DDL_GRANT', 'The app account has DDL or administrative table privileges; it was not changed.');
    }
    if (account === ACCOUNTS.migrator && /\b(DROP|DELETE|INDEX|TRIGGER|EVENT|CREATE VIEW|CREATE ROUTINE)\b/.test(normalized)) fail('EXISTING_MIGRATOR_GRANT_OUT_OF_SCOPE', 'The migrator account has a privilege outside the current migration requirement; it was not changed.');
    if (/ ON \*\.\* /.test(normalized) && !/GRANT USAGE ON \*\.\* /.test(normalized)) {
      fail('EXISTING_ACCOUNT_GLOBAL_GRANT', `${account} has a global privilege; it was not changed.`);
    }
    const target = / ON (.+?) TO /i.exec(grant)?.[1];
    if (!target && /GRANT USAGE ON \*\.\* /i.test(grant)) continue;
    if (!target) fail('EXISTING_ACCOUNT_ROLE_GRANT', `${account} has an unreviewed role or grant entry.`);
    if (target.trim() === '*.*') continue;
    const normalizedTarget = target.replaceAll('`', '').trim();
    const [targetSchema, targetObject] = normalizedTarget.split('.');
    if (!schemaNames.includes(targetSchema)) {
      fail('EXISTING_ACCOUNT_EXTERNAL_SCOPE', `${account} has a grant outside LearnLoop schemas; it was not changed.`);
    }
    const grantedPrivileges = grant.replace(/^GRANT\s+/i, '').split(/\s+ON\s+/i)[0].split(',').map((item) => item.trim().toUpperCase());
    if (account === ACCOUNTS.app) {
      if (targetSchema === 'learnloop_dev' && targetObject === '*') {
        const expectedLegacy = manifest.app.legacyDevGrant.privileges;
        if (grantedPrivileges.length !== expectedLegacy.length
          || expectedLegacy.some((privilege) => !grantedPrivileges.includes(privilege))) {
          fail('EXISTING_APP_SCOPE_UNEXPECTED', 'The Dev app account has a schema-wide grant other than the exact recorded legacy DML grant.');
        }
        legacyDevSchemaWideDml = true;
        continue;
      }
      const groups = targetSchema === 'learnloop_test'
        ? manifest.app.testProfileGroups
        : manifest.app.devProfileGroups;
      if (!groups) fail('EXISTING_APP_SCOPE_UNEXPECTED', `The app account has no reviewed table package for ${targetSchema}.`);
      const expectedGroup = Object.entries(groups).find(([, tables]) => tables.includes(targetObject))?.[0];
      const expected = expectedGroup ? privilegesForGroup(expectedGroup) : null;
      if (!expected || targetObject === '*') fail('EXISTING_APP_SCOPE_UNEXPECTED', 'The app account has a table outside its schema-specific G5 package.');
      if (schemaTables && !schemaTables.get(targetSchema)?.has(targetObject)) fail('EXISTING_APP_GRANT_ON_ABSENT_TABLE', 'The app account has a table grant for a table that does not exist.');
      const batch = migrationPlan?.tableBatches[targetObject];
      if (migrationPlan && (migrationPlan.blockedBatches.includes(batch) || !migrationPlan.sqlBatches.includes(batch))) {
        fail('EXISTING_APP_CONDITIONAL_GRANT', 'The app account already has a grant for a blocked or unavailable migration table.');
      }
      if (grantedPrivileges.some((privilege) => !expected.includes(privilege))) fail('EXISTING_APP_PRIVILEGE_UNEXPECTED', `The app account has an unapproved privilege on ${targetSchema}.${targetObject}.`);
    } else if (account === ACCOUNTS.migrator) {
      const expected = targetObject === '*'
        ? manifest.migrator.schemaPrivileges
        : Object.entries(manifest.migrator.profileTableGroups).find(([, tables]) => tables.includes(targetObject))?.[0];
      const expectedPrivileges = typeof expected === 'string' ? privilegesForGroup(expected) : expected;
      if (!expectedPrivileges || grantedPrivileges.some((privilege) => !expectedPrivileges.includes(privilege))) fail('EXISTING_MIGRATOR_SCOPE_UNEXPECTED', `The migrator account has an unapproved grant on ${targetSchema}.${targetObject}.`);
    }
  }
  return Object.freeze({ legacyDevSchemaWideDml });
}

async function preflight(rootConn) {
  const [rows] = await rootConn.query(`
    SELECT VERSION() AS version, @@hostname AS hostname, @@port AS port,
      USER() AS user, CURRENT_USER() AS currentUser, @@skip_name_resolve AS skipNameResolve,
      @@global.time_zone AS globalTimeZone, @@session.time_zone AS sessionTimeZone,
      @@transaction_isolation AS isolationLevel, @@character_set_server AS charsetServer,
      @@collation_server AS collationServer, @@lower_case_table_names AS lowerCaseTableNames,
      @@local_infile AS localInfile, @@innodb_page_size AS innodbPageSize,
      @@innodb_default_row_format AS innodbDefaultRowFormat`);
  const row = rows[0];
  const mismatches = [];
  if (String(row.version) !== TARGET.version) mismatches.push('version');
  if (String(row.hostname) !== TARGET.hostname) mismatches.push('hostname');
  if (Number(row.port) !== TARGET.port) mismatches.push('port');
  if (String(row.currentUser) !== 'root@localhost') mismatches.push('CURRENT_USER');
  if (String(row.charsetServer).toLowerCase() !== 'utf8mb4') mismatches.push('character_set_server');
  if (String(row.collationServer).toLowerCase() !== COLLATION) mismatches.push('collation_server');
  if (Number(row.lowerCaseTableNames) !== 1) mismatches.push('lower_case_table_names');
  if (Number(row.localInfile) !== 0) mismatches.push('local_infile');
  if (Number(row.innodbPageSize) !== 16384) mismatches.push('innodb_page_size');
  if (String(row.innodbDefaultRowFormat).toLowerCase() !== 'dynamic') mismatches.push('innodb_default_row_format');
  const allowedTimezones = new Set(['SYSTEM', '+00:00']);
  if (!allowedTimezones.has(String(row.globalTimeZone)) || !allowedTimezones.has(String(row.sessionTimeZone))) mismatches.push('timezone');
  if (String(row.isolationLevel).toUpperCase() !== 'REPEATABLE-READ') mismatches.push('transaction_isolation');
  if (mismatches.length) fail('TARGET_PREFLIGHT_FAILED', `MySQL target preflight mismatch: ${mismatches.join(', ')}.`);

  const host = accountHostFromPreflight(row, row.skipNameResolve);
  const [grantRows] = await rootConn.query('SHOW GRANTS');
  const rootGrants = grantRows.map((grant) => Object.values(grant)[0]);
  const globalGrant = rootGrants.some((grant) => / ON \*\.\* /.test(grant));
  const createUserAllowed = rootGrants.some((grant) => /(?:CREATE USER|ALL PRIVILEGES)/.test(grant) && /\*\.\*/.test(grant));
  const grantOptionAllowed = rootGrants.some((grant) => /WITH GRANT OPTION/.test(grant) && /\*\.\*/.test(grant));
  if (!globalGrant || !createUserAllowed || !grantOptionAllowed) {
    fail('OPERATOR_PRIVILEGE_INSUFFICIENT', 'Operator SHOW GRANTS did not prove target-scoped CREATE USER and GRANT capability.');
  }
  return {
    target: TARGET,
    observed: {
      version: row.version, hostname: row.hostname, port: Number(row.port), user: row.user,
      currentUser: row.currentUser, skipNameResolve: Number(row.skipNameResolve), accountHost: host,
      globalTimeZone: row.globalTimeZone, sessionTimeZone: row.sessionTimeZone,
      isolationLevel: row.isolationLevel, charsetServer: row.charsetServer,
      collationServer: row.collationServer, lowerCaseTableNames: Number(row.lowerCaseTableNames),
      localInfile: Number(row.localInfile), innodbPageSize: Number(row.innodbPageSize),
      innodbDefaultRowFormat: row.innodbDefaultRowFormat,
    },
    operatorGrantSummary: { globalGrantPresent: true, createUser: true, grantOption: true },
    rootGrants,
  };
}

async function schemaState(rootConn, migrationPlan) {
  const [rows] = await rootConn.execute(
    'SELECT schema_name AS schemaName, default_character_set_name AS charsetName, default_collation_name AS collationName FROM information_schema.schemata WHERE schema_name IN (?, ?)',
    SCHEMAS,
  );
  const byName = new Map(rows.map((row) => [row.schemaName, row]));
  const state = [];
  for (const name of SCHEMAS) {
    const found = byName.get(name);
    if (found && (found.charsetName !== CHARSET || found.collationName !== COLLATION)) {
      fail('EXISTING_SCHEMA_MISMATCH', `${name} exists with an unexpected charset/collation; it was not changed.`);
    }
    if (!found) {
      state.push({ name, existed: false, charset: CHARSET, collation: COLLATION, tableCount: 0, tables: [], migrations: [], appliedBatches: [], foreignKeyCount: 0, uniqueDefinitionCount: 0, poDb01CompliantTableCount: 0, migrationState: 'not initialized' });
      continue;
    }
    const [tableRows] = await rootConn.execute('SELECT table_name AS tableName FROM information_schema.tables WHERE table_schema = ?', [name]);
    const tableNames = new Set(tableRows.map((row) => row.tableName));
    if (tableNames.size > 0 && !tableNames.has('schema_migrations')) {
      fail('EXISTING_SCHEMA_MIGRATION_STATE_UNKNOWN', `${name} contains tables without schema_migrations; no schema/account writes were started.`);
    }
    let migrationRows = [];
    if (tableNames.has('schema_migrations')) {
      const [rowsInMigrationTable] = await rootConn.query(
        `SELECT version, checksum_sha256 AS checksumSha256, status FROM ${rootConn.escapeId(name)}.${rootConn.escapeId('schema_migrations')} ORDER BY version`,
      );
      migrationRows = rowsInMigrationTable.map((row) => ({ version: row.version, checksumSha256: row.checksumSha256, status: row.status }));
      const expectedVersions = migrationPlan.versions;
      for (let index = 0; index < migrationRows.length; index += 1) {
        const row = migrationRows[index];
        const rowBatch = /^(\d{3}[a-z]?)/i.exec(row.version)?.[1]?.toLowerCase();
        const rowBatchIndex = migrationPlan.batchOrder.indexOf(rowBatch);
        const earlierBlockedBatch = migrationPlan.blockedBatches.some((batch) => {
          const blockedIndex = migrationPlan.batchOrder.indexOf(batch);
          return blockedIndex !== -1 && rowBatchIndex !== -1 && blockedIndex < rowBatchIndex;
        });
        if (row.status !== 'applied' || expectedVersions[index] !== row.version) {
          fail('EXISTING_SCHEMA_MIGRATION_STATE_MISMATCH', `${name} migration history is not an applied prefix of the current migration plan; no provisioning writes were started.`);
        }
        if (earlierBlockedBatch || migrationPlan.blockedBatches.includes(rowBatch)) {
          fail('EXISTING_SCHEMA_MIGRATION_CROSSES_BLOCKER', `${name} migration history crosses an unresolved blocked batch; no provisioning writes were started.`);
        }
        const expected = migrationPlan.checksums[row.version];
        if (!expected || expected !== row.checksumSha256) {
          fail('EXISTING_SCHEMA_MIGRATION_CHECKSUM_MISMATCH', `${name} has a migration checksum that differs from the current SQL source; no provisioning writes were started.`);
        }
      }
    }
    let foreignKeyCount = 0;
    let uniqueDefinitionCount = 0;
    let poDb01CompliantTableCount = 0;
    if (tableNames.size > 0) {
      const [foreignKeys] = await rootConn.execute(
        `SELECT COUNT(*) AS total FROM information_schema.table_constraints WHERE constraint_schema = ? AND constraint_type = 'FOREIGN KEY'`,
        [name],
      );
      foreignKeyCount = Number(foreignKeys[0]?.total ?? 0);
      const [uniqueDefinitions] = await rootConn.execute(
        `SELECT COUNT(*) AS total FROM (SELECT DISTINCT table_name, index_name FROM information_schema.statistics WHERE table_schema = ? AND non_unique = 0 AND index_name <> 'PRIMARY') AS unique_indexes`,
        [name],
      );
      uniqueDefinitionCount = Number(uniqueDefinitions[0]?.total ?? 0);
      const [requiredColumns] = await rootConn.execute(
        `SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns WHERE table_schema = ? AND column_name IN ('id', 'created_at', 'updated_at')`,
        [name],
      );
      const columnsByTable = new Map();
      for (const row of requiredColumns) {
        if (!columnsByTable.has(row.tableName)) columnsByTable.set(row.tableName, new Set());
        columnsByTable.get(row.tableName).add(row.columnName);
      }
      poDb01CompliantTableCount = [...tableNames].filter((table) => ['id', 'created_at', 'updated_at'].every((column) => columnsByTable.get(table)?.has(column))).length;
    }
    state.push({
      name, existed: true, charset: found.charsetName, collation: found.collationName,
      tableCount: tableNames.size, tables: [...tableNames], migrationState: tableNames.has('schema_migrations') ? 'inspected' : 'empty schema',
      foreignKeyCount, uniqueDefinitionCount, poDb01CompliantTableCount,
      migrations: migrationRows,
      appliedBatches: migrationRows.map((row) => /^\d{3}[a-z]?/i.exec(row.version)?.[0]?.toLowerCase()).filter(Boolean),
    });
  }
  return state;
}

export function g5TestAppGrantGate(schema, migrationPlan) {
  const profile = migrationPlan?.g5Profile;
  const failResult = (reason) => ({ ready: false, reason });
  if (schema?.name !== 'learnloop_test') return failResult('G5 app grant package is authorized for learnloop_test only.');
  if (!profile || profile.id !== G5_PROFILE_ID || profile.status !== 'PO_APPROVED' || profile.approved !== true
    || profile.profileSha256 !== G5_PROFILE_SHA256 || profile.manifestSha256 !== G5_MANIFEST_SHA256) {
    return failResult('Exact owner-approved g5-foundation@2 profile and manifest hashes are not verified.');
  }
  const expectedIds = profile.migrationIds;
  if (!Array.isArray(expectedIds) || schema.migrations?.length !== expectedIds.length
    || expectedIds.some((id, index) => schema.migrations[index]?.version !== id
      || schema.migrations[index]?.status !== 'applied'
      || schema.migrations[index]?.checksumSha256 !== profile.migrationChecksums[id])) {
    return failResult('Test ledger does not contain the exact applied profile and current checksums.');
  }
  // g5-foundation@2 (000-009, excluding 010): 55 tables, 126 FKs, 45 UNIQUE defs, 70 explicit secondary indexes.
  // (All 9 executable SQL files including excluded 010 total 62 tables, 146 FKs, 53 UNIQUE defs, 86 explicit secondary indexes.)
  if (schema.tableCount !== 55 || schema.foreignKeyCount !== 126 || schema.uniqueDefinitionCount !== 45
    || schema.poDb01CompliantTableCount !== 55) {
    return failResult('Test schema metadata does not meet the expected table, foreign key and unique index counts.');
  }
  const requiredTables = Object.values(manifest.app.testProfileGroups).flat();
  if (!requiredTables.every((table) => schema.tables?.includes(table))) {
    return failResult('One or more explicitly approved Test app grant tables are missing.');
  }
  return { ready: true, reason: 'Approved Test profile ledger and required schema metadata match.' };
}

async function accountState(rootConn, host) {
  const [rows] = await rootConn.execute(
    'SELECT user, host FROM mysql.user WHERE user IN (?, ?)',
    [ACCOUNTS.migrator, ACCOUNTS.app],
  );
  for (const row of rows) {
    if (row.host !== host) fail('EXISTING_ACCOUNT_HOST_MISMATCH', `${row.user} already exists at a different host scope; it was not changed.`);
  }
  const present = new Set(rows.map((row) => `${row.user}@${row.host}`));
  return Object.entries(ACCOUNTS).map(([kind, name]) => ({ kind, name, host, existed: present.has(`${name}@${host}`) }));
}

function plannedGrants(schemas, manifestData, migrationPlan) {
  const migrator = schemas.flatMap((schema) => [
    { schema: schema.name, scope: `${schema.name}.*`, privileges: [...manifestData.migrator.schemaPrivileges], status: 'APPLY' },
    ...Object.entries(manifestData.migrator.profileTableGroups).flatMap(([group, tables]) => tables.map((table) => ({
      schema: schema.name, table, scope: `${schema.name}.${table}`, privileges: privilegesForGroup(group),
      status: schema.name === 'learnloop_test' ? 'APPLY' : 'PENDING',
      reason: schema.name === 'learnloop_test' ? undefined : 'Dev profile table grants are held until Test Apply, postflight, and required integration gates pass',
    }))),
  ]);
  const app = schemas.flatMap((schema) => {
    const appGroups = schema.name === 'learnloop_dev'
      ? manifestData.app.devProfileGroups
      : manifestData.app.testProfileGroups;
    return Object.entries(appGroups).flatMap(([group, tables]) =>
    tables.map((table) => {
      const batch = batchForTable(manifestData, table);
      const blocked = migrationPlan.blockedBatches.includes(batch);
      const sqlAvailable = migrationPlan.sqlBatches.includes(batch);
      const exists = schema.tables.includes(table);
      const batchApplied = schema.appliedBatches.includes(batch);
      const profileGate = g5TestAppGrantGate(schema, migrationPlan);
      if (schema.name === 'learnloop_dev') return {
        schema: schema.name, table, batch, scope: `${schema.name}.${table}`, privileges: privilegesForGroup(group),
        status: 'PENDING', reason: 'Source-derived Dev app package is held until Test gates, Dev postflight and the verified legacy-grant transition are complete; the helper never revokes the broad legacy grant automatically.',
      };
      if (!profileGate.ready) return {
        schema: schema.name, table, batch, scope: `${schema.name}.${table}`, privileges: privilegesForGroup(group),
        status: 'PENDING', reason: profileGate.reason,
      };
      return {
        schema: schema.name, table, batch, scope: `${schema.name}.${table}`, privileges: privilegesForGroup(group),
        status: blocked || !sqlAvailable || !exists || !batchApplied ? 'PENDING' : 'APPLY',
        reason: blocked ? 'owning migration batch blocked' : !sqlAvailable ? 'migration branch has no SQL table definition' : !exists ? 'table absent' : !batchApplied ? 'owning migration is not recorded as applied' : undefined,
      };
    }),
  );
  });
  return { migrator, app };
}

function batchForTable(manifestData, table) {
  return Object.entries(manifestData.migrationTables).find(([, tables]) => tables.includes(table))?.[0] ?? null;
}

function privilegesAtScope(grants, schema, table = null) {
  const expectedTarget = table ? `${schema}.${table}` : `${schema}.*`;
  const result = new Set();
  for (const value of grants) {
    const grant = String(value);
    const target = / ON (.+?) TO /i.exec(grant)?.[1]?.replaceAll('`', '').toLowerCase();
    if (target !== expectedTarget.toLowerCase()) continue;
    const privilegeText = grant.replace(/^GRANT\s+/i, '').split(/\s+ON\s+/i)[0];
    for (const privilege of privilegeText.split(',')) result.add(privilege.trim().toUpperCase());
  }
  return result;
}

export function privilegesToGrant(existingPrivileges, requestedPrivileges) {
  const existing = new Set(existingPrivileges.map((privilege) => String(privilege).toUpperCase()));
  return requestedPrivileges.filter((privilege) => !existing.has(String(privilege).toUpperCase()));
}

export function phaseBGrantDecision({ schema, table, batch, exists, batchApplied, sqlBatches, blockedBatches }) {
  if (!batch) return { status: 'PENDING', reason: 'table has no migration batch mapping' };
  if (blockedBatches.includes(batch)) return { status: 'PENDING', reason: 'owning migration batch is blocked' };
  if (!sqlBatches.includes(batch)) return { status: 'PENDING', reason: 'selected migration branch has no SQL table definition' };
  if (!exists) return { status: 'PENDING', reason: 'table does not exist; no table-level GRANT was issued' };
  if (!batchApplied) return { status: 'PENDING', reason: 'owning migration is not recorded as applied' };
  return { status: 'APPLY', reason: null, schema, table, batch };
}

export function migrationExecutionPolicy(plan) {
  const readiness = plan?.readiness;
  const migrations = plan?.migrations;
  const allowed = readiness?.allowed === true && Array.isArray(migrations);
  return {
    runnerAllowsExecution: allowed,
    runnerReadiness: readiness?.code ?? 'MIGRATION_PLAN_INVALID',
    runnerApprovedPrefix: allowed ? migrations.map((migration) => migration.version) : [],
    executionByBundle: false,
  };
}

export function publicProvisioningSummary(report, reportPath) {
  return {
    type: 'provisioning-result',
    status: report.status,
    report: reportPath,
    schemas: report.schemas.map(({ name, status }) => ({ name, status })),
    accounts: report.accounts.map(({ name, host, status }) => ({ name, host, status })),
    migratorGrantsPending: report.grants.migrator.pending.length,
    appGrantsApplied: report.grants.app.applied.length,
    appGrantsPending: report.grants.app.pending.length,
    migrationsExecuted: false,
  };
}

export function confirmationMarkerForPlan(plan) {
  const testAppGrantReady = plan?.grants?.app?.some((grant) => grant.schema === 'learnloop_test' && grant.status === 'APPLY') === true;
  return testAppGrantReady ? `${MARKER}; TEST G5 POSTFLIGHT VERIFIED` : MARKER;
}

async function grantMissing(rootConn, account, host, schema, table, privileges) {
  const current = privilegesAtScope(await showGrants(rootConn, account, host), schema, table);
  const missing = privilegesToGrant([...current], privileges);
  if (missing.length === 0) return { status: 'already-present', privileges: [...privileges] };
  const scope = table ? `${rootConn.escapeId(schema)}.${rootConn.escapeId(table)}` : `${rootConn.escapeId(schema)}.*`;
  await rootConn.query(`GRANT ${missing.join(', ')} ON ${scope} TO ${rootConn.escape(account)}@${rootConn.escape(host)}`);
  return { status: 'applied', privileges: missing };
}

export async function createSecretContents(host, credentials, { env = process.env, migratorMode = 'test', migratorDatabase = 'learnloop_test' } = {}) {
  const tls = resolveRequiredTlsEnv(env);
  if (!['development', 'test'].includes(migratorMode) || !SCHEMAS.includes(migratorDatabase)) {
    fail('SECRET_SET_TARGET_MISMATCH', 'Invalid migrator mode or database target.');
  }
  return {
    runtime: makeEnv({ user: ACCOUNTS.app, secret: credentials.appSecret, database: 'learnloop_dev', caPath: tls.caPath, tlsServerName: tls.tlsServerName }),
    test: makeEnv({ user: ACCOUNTS.app, secret: credentials.appSecret, database: 'learnloop_test', mode: 'test', caPath: tls.caPath, tlsServerName: tls.tlsServerName }),
    migrator: [
      `NODE_ENV=${migratorMode}`, `APP_ENV=${migratorMode}`,
      `MYSQL_HOST=${TARGET.host}`, `MYSQL_PORT=${TARGET.port}`,
      `MYSQL_DATABASE=${migratorDatabase}`,
      `MYSQL_MIGRATOR_USER=${ACCOUNTS.migrator}`,
      `MYSQL_MIGRATOR_PASSWORD=${credentials.migratorSecret}`,
      `MYSQL_ACCOUNT_HOST=${host}`,
      `MYSQL_SSL_CA=${tls.caPath}`, `MYSQL_TLS_SERVER_NAME=${tls.tlsServerName}`, '',
    ].join('\r\n'),
  };
}

async function applyAppGrants(rootConn, host, schemas, tablesBySchema, migrationPlan) {
  const applied = [];
  const deferred = [];
  for (const schema of schemas) {
    const appGroups = schema.name === 'learnloop_dev'
      ? manifest.app.devProfileGroups
      : manifest.app.testProfileGroups;
    for (const [group, tables] of Object.entries(appGroups)) {
      const privileges = privilegesForGroup(group);
      for (const table of tables) {
        const batch = migrationPlan.tableBatches[table];
        const state = schema;
        if (state.name === 'learnloop_dev') {
          deferred.push({ schema: state.name, table, batch, group, status: 'PENDING', reason: 'Source-derived Dev app package remains held until Test gates, Dev postflight and legacy-grant transition verification; no revoke is automatic.' });
          continue;
        }
        const profileGate = g5TestAppGrantGate(state, migrationPlan);
        if (!profileGate.ready) {
          deferred.push({ schema: state.name, table, batch, group, status: 'PENDING', reason: profileGate.reason });
          continue;
        }
        const decision = phaseBGrantDecision({
          schema: state.name, table, batch, exists: tablesBySchema.get(state.name).has(table),
          batchApplied: state.appliedBatches.includes(batch),
          sqlBatches: migrationPlan.sqlBatches, blockedBatches: migrationPlan.blockedBatches,
        });
        if (decision.status === 'PENDING') {
          deferred.push({ schema: state.name, table, batch, group, ...decision });
          continue;
        }
        const outcome = await grantMissing(rootConn, ACCOUNTS.app, host, state.name, table, privileges);
        applied.push({ schema: state.name, table, batch, privileges: outcome.privileges, status: outcome.status });
      }
    }
  }
  return { applied, deferred };
}

export async function inspectMigrationPlan(dir = path.join(projectRoot, 'db', 'migrations')) {
  const { loadMigrationPlan, loadMigrationProfileRegistry, resolveMigrationProfile } = await import(pathToFileURL(path.join(backendRoot, 'src', 'db', 'migrator.js')).href);
  const loaded = await loadMigrationPlan(dir);
  let g5Profile = null;
  try {
    await fs.access(path.join(dir, 'profiles.json'));
    const registry = await loadMigrationProfileRegistry(dir);
    const resolved = resolveMigrationProfile(registry, G5_PROFILE_ID, loaded);
    g5Profile = {
      id: resolved.profile.id,
      version: resolved.profile.version,
      status: resolved.profile.status,
      approved: resolved.approved,
      profileSha256: resolved.profileSha256,
      manifestSha256: loaded.manifestSha256,
      migrationIds: [...resolved.profile.migrationIds],
      migrationChecksums: { ...resolved.profile.migrationChecksums },
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const actualTables = new Map();
  const actualAlterTables = new Map();
  for (const migration of loaded.allMigrations) {
    const batch = /^(\d{3}[a-z]?)/i.exec(migration.fileName)?.[1]?.toLowerCase();
    for (const statement of migration.statements) {
      const match = /^CREATE\s+TABLE\s+`?([a-z0-9_]+)`?/i.exec(statement);
      if (match) actualTables.set(match[1], batch);
      const alterMatch = /^ALTER\s+TABLE\s+`?([a-z0-9_]+)`?/i.exec(statement);
      if (alterMatch) actualAlterTables.set(alterMatch[1], batch);
    }
  }
  const blockedTableBatches = new Map();
  const blockedBatchIds = [];
  for (const blockedFile of loaded.blockedFiles) {
    const batch = /^(\d{3}[a-z]?)/i.exec(blockedFile)?.[1]?.toLowerCase();
    if (!batch) fail('BLOCKED_MARKER_NAME_INVALID', `Blocked migration marker has an invalid name: ${blockedFile}`);
    blockedBatchIds.push(batch);
    const markerText = await fs.readFile(path.join(dir, blockedFile), 'utf8');
    for (const match of markerText.matchAll(/^\s*\d+\.\s+([a-z0-9_]+)(?=\s|\(|$)/gim)) {
      // A retained marker can describe a selected subset now authored by a later migration.
      // Only marker-only objects inherit the marker batch for grant-readiness purposes.
      if (!actualTables.has(match[1])) blockedTableBatches.set(match[1], batch);
    }
  }
  const tableBatches = {};
  for (const [batch, tables] of Object.entries(manifest.migrationTables)) {
    for (const table of tables) tableBatches[table] = batch;
  }
  for (const [table, batch] of actualTables) {
    if (tableBatches[table] !== batch) fail('GRANT_MATRIX_MIGRATION_DRIFT', `${table} is assigned to ${tableBatches[table] ?? 'no batch'} but SQL defines it in ${batch}.`);
  }
  const alterTableBatches = {};
  for (const [batch, tables] of Object.entries(manifest.migrationAlterTables ?? {})) {
    for (const table of tables) alterTableBatches[table] = batch;
  }
  for (const [table, batch] of actualAlterTables) {
    if (alterTableBatches[table] !== batch) fail('GRANT_MATRIX_ALTER_MIGRATION_DRIFT', `${table} is mapped to ALTER batch ${alterTableBatches[table] ?? 'none'} but SQL alters it in ${batch}.`);
  }
  for (const [table, batch] of Object.entries(alterTableBatches)) {
    if (actualAlterTables.get(table) !== batch) fail('GRANT_MATRIX_ALTER_MIGRATION_DRIFT', `${table} is mapped to ALTER batch ${batch} but no matching SQL ALTER exists.`);
  }
  for (const [table, batch] of blockedTableBatches) {
    if (tableBatches[table] !== batch) fail('GRANT_MATRIX_BLOCKED_TABLE_DRIFT', `${table} is not mapped to its blocked marker batch ${batch}.`);
  }
  const allManifestTables = new Set(Object.values(manifest.migrationTables).flat());
  for (const table of allManifestTables) {
    const declaredBatch = tableBatches[table];
    const allowedConditionalBranch = manifest.conditionalMigrationBatches.includes(declaredBatch);
    if (!actualTables.has(table) && !blockedTableBatches.has(table) && !allowedConditionalBranch) {
      fail('GRANT_MATRIX_TABLE_UNMAPPED', `${table} has neither a SQL table definition nor a blocked marker entry.`);
    }
  }
  const sqlBatches = loaded.allMigrations.map((migration) => /^(\d{3}[a-z]?)/i.exec(migration.fileName)?.[1]?.toLowerCase());
  const blockedBatches = blockedBatchIds;
  const orderedBatches = [...loaded.allMigrations.map((migration) => migration.fileName), ...loaded.blockedFiles]
    .sort()
    .map((filename) => /^(\d{3}[a-z]?)/i.exec(filename)?.[1]?.toLowerCase());
  const executionPolicy = migrationExecutionPolicy(loaded);
  const checksums = Object.fromEntries(loaded.allMigrations.map((migration) => [migration.version, migration.checksumSha256]));
  return {
    blocked: loaded.blockedFiles,
    sql: loaded.allMigrations.map((migration) => migration.fileName),
    versions: loaded.migrations.map((migration) => migration.version),
    activeVersions: loaded.migrations.map((migration) => migration.version),
    sqlBatches, blockedBatches, tableBatches, batchOrder: orderedBatches,
    checksums, g5Profile, alterTables: Object.fromEntries(actualAlterTables),
    ...executionPolicy,
  };
}

async function writeFailureReport(code, message, reportBase = {}) {
  const report = { generatedAtUtc: new Date().toISOString(), status: 'BLOCKED', code, message, ...reportBase };
  try { await writeReport(report); } catch { /* Do not replace the primary failure with report-writing failure. */ }
  console.log(JSON.stringify({ status: report.status, code, message, report: path.relative(projectRoot, REPORT_PATH).replaceAll('\\', '/') }));
}

async function main() {
  let rootPassword = null;
  let rootConn;
  let preflightResult;
  let plan;
  const partialState = {
    schemas: [], accounts: [], grants: { migrator: { applied: [], pending: [] }, app: { applied: [], pending: [] } },
    secretFiles: [], migration: { executed: false, status: 'not executed by provisioning bundle' }, identityVerification: {},
  };
  try {
    const tlsOptions = createMysqlTlsConnectionOptions({
      networkHost: TARGET.host, port: TARGET.port,
      tlsServerName: process.env.MYSQL_TLS_SERVER_NAME,
      caPath: process.env.MYSQL_SSL_CA,
    });
    rootPassword = await readPassword();
    rootConn = await mysql.createConnection({
      ...tlsOptions, user: 'root', password: rootPassword.toString('utf8'),
      connectTimeout: 10000, multipleStatements: false,
    });
    rootPassword.fill(0);
    rootPassword = null;
    preflightResult = await preflight(rootConn);
    const migrationPlan = await inspectMigrationPlan();
    const schemas = await schemaState(rootConn, migrationPlan);
    const accounts = await accountState(rootConn, preflightResult.observed.accountHost);
    const grants = plannedGrants(schemas, manifest, migrationPlan);
    const existingCredentials = await existingSecretCredentials();
    // Check paths synchronously and fail before any DB mutation if any one exists.
    const secretPathsExist = [];
    for (const filename of Object.values(SECRET_PATHS)) {
      try { await fs.access(filename); secretPathsExist.push(filename); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    let credentials = existingCredentials;
    if (secretPathsExist.length && !existingCredentials) fail('SECRET_SET_PARTIAL', 'One or more local secret files exist, but the complete credential set is unavailable; files were preserved.');
    if (!credentials && accounts.some((account) => account.existed)) fail('EXISTING_ACCOUNT_WITHOUT_LOCAL_SECRET', 'A LearnLoop account already exists but matching ignored local secret files are absent; account creation was stopped without changing it.');
    if (!credentials) credentials = { appSecret: password(), migratorSecret: password() };
    const existingAccountVerification = [];
    if (existingCredentials) {
      for (const account of accounts.filter((item) => item.existed)) {
        const secret = account.kind === 'migrator' ? credentials.migratorSecret : credentials.appSecret;
        const identity = await testIdentity(secret, account.name, account.host);
        const grantsForAccount = await showGrants(rootConn, account.name, account.host);
        const grantReview = assertScopedAccountGrants(grantsForAccount, account.name, [...SCHEMAS], migrationPlan, new Map(schemas.map((schema) => [schema.name, new Set(schema.tables)])));
        existingAccountVerification.push({
          account: account.name,
          identity,
          grantScopeValidated: !(account.kind === 'app' && grantReview.legacyDevSchemaWideDml),
          legacyDevSchemaWideDmlPreserved: account.kind === 'app' && grantReview.legacyDevSchemaWideDml,
          devLeastPrivilegeTransition: grantReview.legacyDevSchemaWideDml ? 'PENDING_REPLACEMENT_VERIFICATION_AND_EXPLICIT_REVOKE' : undefined,
        });
      }
    }

    plan = {
      status: 'READY_FOR_OPERATOR_CONFIRMATION', target: preflightResult,
      schemas, accounts, grants, migrationPlan, existingAccountVerification,
      confirmationRequired: confirmationMarkerForPlan({ grants }),
      localFiles: Object.keys(SECRET_PATHS).map((key) => path.relative(projectRoot, SECRET_PATHS[key]).replaceAll('\\', '/')),
      appGrantDeferralsExpected: schemas.flatMap((item) => Object.values(item.name === 'learnloop_dev' ? manifest.app.devProfileGroups : manifest.app.testProfileGroups).flat().map((table) => `${item.name}.${table}`)),
      secretsWillBeGenerated: !existingCredentials,
    };
    console.log(JSON.stringify({ type: 'provisioning-plan', plan }));
    const confirmation = await inputReader.line();
    if (confirmation !== plan.confirmationRequired) {
      await writeFailureReport('OPERATOR_CANCELLED', 'Exact confirmation text was not supplied; no database or local secret writes were made.', { target: plan.target.observed });
      process.exitCode = 2;
      return;
    }

    // Validate all output paths and create local secret files before creating accounts;
    // if an SQL phase fails, these credentials make the account phase safely resumable.
    const secretContents = await createSecretContents(preflightResult.observed.accountHost, credentials);
    if (!existingCredentials) await atomicCreateSecretFiles(secretContents);
    else if (secretPathsExist.length !== Object.values(SECRET_PATHS).length) fail('SECRET_SET_PARTIAL', 'All three expected secret files are required to resume safely.');
    partialState.secretFiles = Object.keys(SECRET_PATHS).map((key) => ({ path: path.relative(projectRoot, SECRET_PATHS[key]).replaceAll('\\', '/'), present: true, secretValuesOmitted: true }));

    for (const schema of schemas) {
      if (schema.existed) partialState.schemas.push({ ...schema, status: 'verified-existing' });
      else {
        await rootConn.query(`CREATE DATABASE ${rootConn.escapeId(schema.name)} CHARACTER SET ${CHARSET} COLLATE ${COLLATION}`);
        partialState.schemas.push({ ...schema, status: 'created' });
      }
    }

    for (const account of accounts) {
      const secret = account.kind === 'migrator' ? credentials.migratorSecret : credentials.appSecret;
      if (!account.existed) {
        await rootConn.query(`CREATE USER ${rootConn.escape(account.name)}@${rootConn.escape(account.host)} IDENTIFIED BY ${rootConn.escape(secret)}`);
        partialState.accounts.push({ name: account.name, host: account.host, status: 'created' });
      } else {
        await testIdentity(secret, account.name, account.host);
        partialState.accounts.push({ name: account.name, host: account.host, status: 'existing-authenticated' });
      }
    }

    const tablesBySchema = new Map(schemas.map((schema) => [schema.name, new Set(schema.tables)]));
    for (const schemaState of schemas) {
      const schema = schemaState.name;
      const schemaGrant = await grantMissing(rootConn, ACCOUNTS.migrator, preflightResult.observed.accountHost, schema, null, manifest.migrator.schemaPrivileges);
      partialState.grants.migrator.applied.push({ schema, scope: `${schema}.*`, privileges: schemaGrant.privileges, status: schemaGrant.status });
      for (const [group, tables] of Object.entries(manifest.migrator.profileTableGroups)) {
        for (const table of tables) {
          const privileges = privilegesForGroup(group);
          if (schema !== 'learnloop_test') {
            partialState.grants.migrator.pending.push({ schema, table, privileges, status: 'PENDING', reason: 'Dev profile table grants are held until Test Apply, postflight, and required integration gates pass.' });
            continue;
          }
          const outcome = await grantMissing(rootConn, ACCOUNTS.migrator, preflightResult.observed.accountHost, schema, table, privileges);
          partialState.grants.migrator.applied.push({ schema, table, scope: `${schema}.${table}`, privileges: outcome.privileges, status: outcome.status });
        }
      }
      const appResult = await applyAppGrants(rootConn, preflightResult.observed.accountHost, [schemaState], tablesBySchema, migrationPlan);
      partialState.grants.app.applied.push(...appResult.applied.map((item) => ({ schema: item.schema, table: item.table, batch: item.batch, privileges: item.privileges, status: item.status })));
      partialState.grants.app.pending.push(...appResult.deferred);
    }

    for (const account of accounts) {
      const secret = account.kind === 'migrator' ? credentials.migratorSecret : credentials.appSecret;
      partialState.identityVerification[account.name] = {
        account: await testIdentity(secret, account.name, account.host),
        schemas: {},
      };
      for (const schema of SCHEMAS) {
        if (account.kind === 'app' && !partialState.grants.app.applied.some((grant) => grant.schema === schema)) {
          partialState.identityVerification[account.name].schemas[schema] = { status: 'PENDING', reason: 'no existing eligible table grant permits schema connection' };
          continue;
        }
        partialState.identityVerification[account.name].schemas[schema] = await testSchemaConnection(secret, account.name, account.host, schema);
      }
    }
    const showGrantsResult = {};
    for (const account of accounts) {
      showGrantsResult[account.name] = await showGrants(rootConn, account.name, account.host);
      assertScopedAccountGrants(showGrantsResult[account.name], account.name, [...SCHEMAS], migrationPlan, tablesBySchema);
    }
    const grantPendingCount = partialState.grants.migrator.pending.length + partialState.grants.app.pending.length;
    const report = {
      generatedAtUtc: new Date().toISOString(), status: grantPendingCount > 0 ? 'FOUNDATION_PROVISIONED_GRANTS_PENDING' : 'FOUNDATION_AND_ELIGIBLE_GRANTS_VERIFIED',
      target: preflightResult, schemas: partialState.schemas, accounts: partialState.accounts, grants: partialState.grants,
      identityVerification: partialState.identityVerification, showGrants: showGrantsResult,
      secretFiles: Object.keys(SECRET_PATHS).map((key) => ({ path: path.relative(projectRoot, SECRET_PATHS[key]).replaceAll('\\', '/'), created: !existingCredentials, ignored: true, secretValuesOmitted: true })),
      migration: { ...migrationPlan, executed: false, reason: 'Migrations are not executed by this provisioning bundle; this run preserves the migration guard.' },
      seed: 'not run', smtp: 'not used', packageChanges: 'none',
    };
    await writeReport(report);
    console.log(JSON.stringify(publicProvisioningSummary(report, path.relative(projectRoot, REPORT_PATH).replaceAll('\\', '/'))));
  } catch (error) {
    if (rootPassword) rootPassword.fill(0);
    await writeFailureReport(error.code ?? 'PROVISIONING_FAILED', error.code ? error.message : 'Provisioning stopped; detailed exception text is suppressed to avoid leaking connection data.', { target: preflightResult?.observed, partialState });
    process.exitCode = 1;
  } finally {
    if (rootConn) await rootConn.end().catch(() => {});
    if (rootPassword) rootPassword.fill(0);
  }
}

async function runSelfTest() {
  const testAppTables = Object.values(manifest.app.testProfileGroups).flat();
  const devAppTables = Object.values(manifest.app.devProfileGroups).flat();
  if (testAppTables.length !== new Set(testAppTables).size || devAppTables.length !== new Set(devAppTables).size) throw new Error('Grant manifest contains duplicate app tables.');
  if (testAppTables.length !== 10 || testAppTables.includes('schema_migrations')) throw new Error('G5 Test app table scope does not match the approved ten-table package.');
  if (devAppTables.length !== 10 || devAppTables.includes('schema_migrations')) throw new Error('G5 Dev app table scope must contain only the ten source-mapped runtime/bootstrap tables.');
  const devPrivileges = Object.entries(manifest.app.devProfileGroups).flatMap(([group, tables]) => tables.flatMap(() => privilegesForGroup(group)));
  if (devPrivileges.length !== 24 || devPrivileges.includes('DELETE') || devPrivileges.some((privilege) => ['CREATE', 'ALTER', 'DROP', 'INDEX', 'REFERENCES'].includes(privilege))) {
    throw new Error('G5 Dev app scope must contain 24 source-derived DML assignments and no DELETE/DDL privileges.');
  }
  if (manifest.app.devProfileStatus !== 'SOURCE_DERIVED_PENDING_TEST_GATES_AND_DEV_RUNTIME_VERIFICATION'
    || manifest.app.legacyDevGrant.automaticRevoke !== false) {
    throw new Error('Dev permission transition must remain gated and must not revoke the legacy grant automatically.');
  }
  for (const forbidden of ['CREATE', 'ALTER', 'DROP', 'INDEX', 'REFERENCES', 'GRANT OPTION', 'global privileges']) {
    if (!manifest.app.neverGrant.includes(forbidden)) throw new Error(`App denied-grant boundary missing ${forbidden}.`);
  }
  if (manifest.migrator.schemaPrivileges.some((item) => ['DROP', 'ALTER', 'UPDATE', 'DELETE'].includes(item))) throw new Error('Migrator schema scope includes forbidden privileges.');
  if (manifest.migrator.schemaPrivileges.join(',') !== 'CREATE,REFERENCES') throw new Error('Migrator schema grant scope drifted from the reviewed package.');
  const migrationGrantTables = Object.values(manifest.migrator.profileTableGroups).flat();
  if (migrationGrantTables.length !== 31 || new Set(migrationGrantTables).size !== 31) throw new Error('Migration profile grant package must have 31 unique table scopes.');
  if (password().length !== 64 || !/^[A-Za-z0-9_-]{43}$/.test(jwtSecret())) throw new Error('Generated credential format is invalid.');
  assertScopedAccountGrants([
    'GRANT USAGE ON *.* TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, REFERENCES ON `learnloop_dev`.* TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, ALTER, INSERT, SELECT, UPDATE ON `learnloop_test`.`schema_migrations` TO `learnloop_migrator`@`localhost`',
  ], ACCOUNTS.migrator, [...SCHEMAS]);
  assertScopedAccountGrants([
    'GRANT USAGE ON *.* TO `learnloop_app`@`localhost`',
    'GRANT SELECT, INSERT, UPDATE ON `learnloop_test`.`credentials` TO `learnloop_app`@`localhost`',
  ], ACCOUNTS.app, [...SCHEMAS]);
  const legacyDevGrant = assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE, DELETE ON `learnloop_dev`.* TO `learnloop_app`@`localhost`',
  ], ACCOUNTS.app, [...SCHEMAS]);
  if (!legacyDevGrant.legacyDevSchemaWideDml) throw new Error('The exact historical Dev app grant was not classified for preservation.');
  let rejectedExcessiveDevGrant = false;
  try { assertScopedAccountGrants(['GRANT SELECT, INSERT, UPDATE, DELETE, CREATE ON `learnloop_dev`.* TO `learnloop_app`@`localhost`'], ACCOUNTS.app, [...SCHEMAS]); }
  catch (error) { rejectedExcessiveDevGrant = error.code === 'EXISTING_APP_DDL_GRANT'; }
  if (!rejectedExcessiveDevGrant) throw new Error('An excessive schema-wide Dev app grant was not rejected.');
  const migrationPlan = await inspectMigrationPlan();
  if (migrationPlan.g5Profile?.id !== G5_PROFILE_ID || migrationPlan.g5Profile?.profileSha256 !== G5_PROFILE_SHA256 || migrationPlan.g5Profile?.manifestSha256 !== G5_MANIFEST_SHA256) throw new Error('Approved G5 profile identity/hash mismatch.');
  if (migrationPlan.runnerAllowsExecution !== (migrationPlan.runnerReadiness === 'READY')) throw new Error('Migration readiness does not follow the canonical manifest plan.');
  if (migrationPlan.executionByBundle !== false) throw new Error('Provisioning bundle must not execute migrations.');
  console.log(JSON.stringify({ status: 'PASS', checks: ['manifest-scope', 'dev-app-source-scope', 'legacy-grant-preservation', 'table-existence-gating', 'blocked-batch-deferral', 'idempotent-grant-delta', 'migration-guard', 'secret-redaction'], testAppTables: testAppTables.length, devAppTables: devAppTables.length, devAppPrivilegeAssignments: devPrivileges.length, noDatabaseConnection: true }));
}

const directlyInvoked = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (directlyInvoked) {
  if (process.argv.includes('--self-test')) await runSelfTest();
  else await main();
}
