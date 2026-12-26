import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isIP } from 'node:net';
import { z } from 'zod';
import { createDbGateway } from '../db/gateway.js';
import {
  loadMigrationPlan,
  loadMigrationProfileRegistry,
  getMigrationProfileManifestFile,
  getMigrationManifestHashes,
  resolveMigrationProfile,
  runMigrations,
} from '../db/migrator.js';

export const ALLOWED_MIGRATION_DATABASES = Object.freeze(['learnloop_dev', 'learnloop_test']);
export const MIGRATION_ACCOUNT = 'learnloop_migrator';
export const MIGRATION_HOST = '127.0.0.1';
export const MIGRATION_PORT = 3307;
const SERVER_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// approved isolated UAT instance: only learnloop_dev, and only when the UAT runner declares it.
export const UAT_MIGRATION_PORT = 3308;

const CLI_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIRECTORY = path.resolve(CLI_DIRECTORY, '../../../db/migrations');

const migrationEnvironmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test']),
  APP_ENV: z.enum(['development', 'test']),
  MYSQL_HOST: z.string().trim().min(1),
  MYSQL_PORT: z.coerce.number().int().min(1).max(65535),
  MYSQL_DATABASE: z.string().trim().min(1),
  MYSQL_MIGRATOR_USER: z.string().trim().min(1),
  MYSQL_MIGRATOR_PASSWORD: z.string().min(1),
  MYSQL_SSL_CA: z.string().trim().min(1),
  MYSQL_TLS_SERVER_NAME: z.string().trim().min(1).refine((value) => isIP(value) === 0),
});

const SAFE_FAILURES = Object.freeze({
  MIGRATION_ARGS_INVALID: 'Invalid command arguments.',
  MIGRATION_TARGET_REQUIRED: 'Choose an explicit allowed database target.',
  MIGRATION_TARGET_FORBIDDEN: 'Only learnloop_dev and learnloop_test are allowed.',
  MIGRATION_PROFILE_REQUIRED: 'Choose a named migration profile; the full ACTIVE set is never selected implicitly.',
  MIGRATION_PROFILE_UNKNOWN: 'The requested migration profile is not defined.',
  MIGRATION_PROFILE_INVALID: 'Migration profile metadata is invalid or inconsistent with the manifest.',
  MIGRATION_PROFILE_CHECKSUM_MISMATCH: 'The migration profile checksum does not match its immutable migration ID/checksum definition.',
  MIGRATION_PROFILE_MANIFEST_DRIFT: 'A migration in the profile differs from the manifest checksum; no DDL was started.',
  MIGRATION_MANIFEST_HASH_MISMATCH: 'A migration manifest differs from its registered SHA-256; no DDL was started.',
  MIGRATION_PROFILE_BASE_INVALID: 'The incremental profile base does not match an approved profile and manifest; no DDL was started.',
  MIGRATION_PROFILE_BASE_NOT_APPLIED: 'The approved base profile is not fully present in the target ledger; no incremental DDL was started.',
  MIGRATION_LEDGER_INVALID: 'The migration ledger is malformed or unreadable; no migration DDL was started.',
  MIGRATION_LEDGER_DUPLICATE_VERSION: 'The migration ledger contains duplicate version rows; no migration DDL was started.',
  MIGRATION_PROFILE_NOT_APPROVED: 'The migration profile is pending explicit owner approval for its exact profile checksum; apply is refused.',
  MIGRATION_PROFILE_DEPENDENCY_MISSING: 'The selected profile is not dependency-closed; no DDL was started.',
  MIGRATION_PROFILE_ORDER_INVALID: 'The selected profile order violates a declared migration dependency; no DDL was started.',
  MIGRATION_MANIFEST_VERSION_CONFLICT: 'Versioned manifests disagree about a migration identity or checksum; no DDL was started.',
  MIGRATION_PROFILE_NOT_EXECUTABLE: 'The profile includes a blocked, deferred, or non-active migration; no DDL was started.',
  MIGRATION_HISTORY_OUTSIDE_PROFILE: 'The migration ledger contains a version outside this profile; stop for operator review.',
  MIGRATION_CONFIRMATION_REQUIRED: 'Apply requires --confirm-database with the exact target name.',
  MIGRATION_ENV_INVALID: 'Migration environment is incomplete or invalid; secret values were not displayed.',
  MIGRATION_ENV_TARGET_MISMATCH: 'The environment profile or configured database does not match the selected target.',
  MIGRATION_ENDPOINT_NOT_ALLOWED: 'The migration CLI is restricted to the approved local MySQL80_2 endpoint.',
  MIGRATION_ACCOUNT_FORBIDDEN: 'Apply requires the dedicated learnloop_migrator account, separate from the runtime app account.',
  MIGRATION_DATABASE_IDENTITY_MISMATCH: 'The connected session selected a different database than the confirmed target.',
  MIGRATION_ACCOUNT_IDENTITY_MISMATCH: 'CURRENT_USER() is not the approved learnloop_migrator@localhost identity.',
  MIGRATION_GRANTS_UNSUPPORTED: 'The effective grants contain a role, revoke, or grant form the preflight cannot safely interpret.',
  MIGRATION_GRANTS_EXCESSIVE: 'The migrator identity has privileges or grant scopes outside the reviewed least-privilege allowlist.',
  MIGRATION_GRANTS_INSUFFICIENT: 'The migrator account lacks one or more required least-privilege grants; no DDL was started.',
  MIGRATION_PREFLIGHT_FAILED: 'TLS, database identity, or grant preflight failed; no migration DDL was started.',
  MIGRATION_CHECKSUM_MISMATCH: 'A migration checksum differs from the manifest; no DDL was started.',
  BLOCKED_MIGRATION_DEPENDENCY: 'An active migration depends on an unselected or blocked entry; no DDL was started.',
  MIGRATION_LOCK_UNAVAILABLE: 'Another migration runner owns the database lock.',
  MIGRATION_STATEMENT_FAILED: 'Migration DDL failed. MySQL may have committed earlier statements; stop and inspect schema and ledger before any retry.',
  MIGRATION_LEDGER_WRITE_FAILED: 'Migration DDL ran but its ledger row was not confirmed; stop and inspect schema and ledger before any retry.',
});

function migrationError(code, message = SAFE_FAILURES[code] ?? 'Migration command failed safely.') {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function parseMigrationArguments(argv = []) {
  let database;
  let profile;
  let confirmedDatabase;
  let apply = false;
  let help = false;
  const seen = new Set();

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      if (seen.has('help')) throw migrationError('MIGRATION_ARGS_INVALID');
      seen.add('help');
      help = true;
      continue;
    }
    if (argument === '--apply') {
      if (seen.has('apply')) throw migrationError('MIGRATION_ARGS_INVALID');
      seen.add('apply');
      apply = true;
      continue;
    }
    if (argument === '--database' || argument === '--confirm-database' || argument === '--profile') {
      if (seen.has(argument)) throw migrationError('MIGRATION_ARGS_INVALID');
      seen.add(argument);
      const value = argv[index + 1];
      if (typeof value !== 'string' || value.startsWith('--') || value === '') {
        throw migrationError('MIGRATION_ARGS_INVALID');
      }
      if (argument === '--database') database = value;
      else if (argument === '--confirm-database') confirmedDatabase = value;
      else profile = value;
      index += 1;
      continue;
    }
    throw migrationError('MIGRATION_ARGS_INVALID');
  }

  if (help) return Object.freeze({ help: true, apply: false });
  if (!database) throw migrationError('MIGRATION_TARGET_REQUIRED');
  if (!ALLOWED_MIGRATION_DATABASES.includes(database)) throw migrationError('MIGRATION_TARGET_FORBIDDEN');
  if (!profile) throw migrationError('MIGRATION_PROFILE_REQUIRED');
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(profile)) throw migrationError('MIGRATION_ARGS_INVALID');
  if (apply && confirmedDatabase !== database) throw migrationError('MIGRATION_CONFIRMATION_REQUIRED');
  if (!apply && confirmedDatabase !== undefined) throw migrationError('MIGRATION_ARGS_INVALID');
  return Object.freeze({ help: false, database, profile, confirmedDatabase, apply });
}

export function validateMigrationEnvironment(rawEnv, targetDatabase) {
  const result = migrationEnvironmentSchema.safeParse(rawEnv);
  if (!result.success) throw migrationError('MIGRATION_ENV_INVALID');
  const config = result.data;
  const expectedEnv = targetDatabase === 'learnloop_test' ? 'test' : 'development';
  if (config.MYSQL_DATABASE !== targetDatabase || config.APP_ENV !== expectedEnv || config.NODE_ENV !== expectedEnv) {
    throw migrationError('MIGRATION_ENV_TARGET_MISMATCH');
  }
  const uat = rawEnv.LEARNLOOP_UAT === '1' && targetDatabase === 'learnloop_dev';
  // Any other port is accepted only for a server whose identity was pinned when it was created
  // (scripts/local-mysql.mjs); the connected server_uuid is checked again before any DDL.
  const pinnedUuid = !uat && SERVER_UUID.test(rawEnv.LEARNLOOP_LOCAL_SERVER_UUID ?? '')
    ? rawEnv.LEARNLOOP_LOCAL_SERVER_UUID.toLowerCase() : null;
  const portAllowed = uat ? config.MYSQL_PORT === UAT_MIGRATION_PORT
    : config.MYSQL_PORT === MIGRATION_PORT || (pinnedUuid !== null && config.MYSQL_PORT !== UAT_MIGRATION_PORT);
  if (config.MYSQL_HOST !== MIGRATION_HOST || !portAllowed) {
    throw migrationError('MIGRATION_ENDPOINT_NOT_ALLOWED');
  }
  const normalizedAppUser = String(rawEnv.MYSQL_USER ?? '').trim().toLowerCase();
  if (config.MYSQL_MIGRATOR_USER !== MIGRATION_ACCOUNT
    || normalizedAppUser === MIGRATION_ACCOUNT) {
    throw migrationError('MIGRATION_ACCOUNT_FORBIDDEN');
  }
  if (/^(?:REPLACE_WITH_|CHANGEME|TODO_SECRET)/i.test(config.MYSQL_MIGRATOR_PASSWORD)
    || /(?:REPLACE_WITH_|CHANGEME|TODO_SECRET)/i.test(config.MYSQL_SSL_CA)
    || /(?:REPLACE_WITH_|CHANGEME|TODO_SECRET)/i.test(config.MYSQL_TLS_SERVER_NAME)) {
    throw migrationError('MIGRATION_ENV_INVALID');
  }
  return Object.freeze({
    NODE_ENV: config.NODE_ENV,
    APP_ENV: config.APP_ENV,
    MYSQL_HOST: config.MYSQL_HOST,
    MYSQL_PORT: config.MYSQL_PORT,
    MYSQL_USER: config.MYSQL_MIGRATOR_USER,
    MYSQL_PASSWORD: config.MYSQL_MIGRATOR_PASSWORD,
    MYSQL_DATABASE: config.MYSQL_DATABASE,
    MYSQL_SSL_CA: config.MYSQL_SSL_CA,
    MYSQL_TLS_SERVER_NAME: config.MYSQL_TLS_SERVER_NAME,
    ...(pinnedUuid && { expectedServerUuid: pinnedUuid }),
  });
}

async function verifyPinnedServer(conn, config) {
  if (!config.expectedServerUuid) return;
  const [[row]] = await conn.query('SELECT @@server_uuid AS uuid, @@port AS port');
  if (String(row?.uuid).toLowerCase() !== config.expectedServerUuid || Number(row?.port) !== config.MYSQL_PORT) {
    throw migrationError('MIGRATION_ENDPOINT_NOT_ALLOWED');
  }
}

function removeLeadingComments(statement) {
  return String(statement).replace(/^(?:\s|--[^\r\n]*(?:\r?\n|$)|#[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/\s*)+/g, '').trim();
}

function extractTableName(statement, command, targetDatabase) {
  const normalized = removeLeadingComments(statement);
  const tableKeyword = command === 'UPDATE' ? '' : '\\s+TABLE';
  const optionalCreateClause = command === 'CREATE' ? '(?:\\s+IF\\s+NOT\\s+EXISTS)?' : '';
  const match = new RegExp(`^${command}${tableKeyword}\\s+${optionalCreateClause}\\s*(?:(?:\\x60([^\\x60]+)\\x60|([A-Za-z0-9_$]+))\\s*\\.\\s*)?(?:\\x60([^\\x60]+)\\x60|([A-Za-z0-9_$]+))`, 'i').exec(normalized);
  if (!match) throw migrationError('MIGRATION_PRIVILEGES_UNSUPPORTED');
  const schema = match[1] ?? match[2];
  const table = match[3] ?? match[4];
  if (schema && schema.toLowerCase() !== targetDatabase.toLowerCase()) {
    throw migrationError('MIGRATION_PRIVILEGES_UNSUPPORTED');
  }
  return table.toLowerCase();
}

export function collectMigrationPrivilegeRequirements(migrations, targetDatabase) {
  if (!Array.isArray(migrations) || !ALLOWED_MIGRATION_DATABASES.includes(targetDatabase)) {
    throw migrationError('MIGRATION_PRIVILEGES_UNSUPPORTED');
  }
  const databasePrivileges = new Set(['CREATE']);
  const tablePrivileges = new Map([['schema_migrations', new Set(['SELECT', 'INSERT'])]]);
  const migrationTables = new Set();
  const backfillTables = new Set();
  const backfillReadTables = new Set();

  for (const migration of migrations) {
    for (const statement of migration.statements ?? []) {
      const normalized = removeLeadingComments(statement);
      if (/^CREATE\s+TABLE\b/i.test(normalized)) {
        extractTableName(normalized, 'CREATE', targetDatabase);
        if (/\bREFERENCES\b/i.test(normalized)) databasePrivileges.add('REFERENCES');
      } else if (/^ALTER\s+TABLE\b/i.test(normalized)) {
        const table = extractTableName(normalized, 'ALTER', targetDatabase);
        migrationTables.add(table);
      } else if (/^UPDATE\b/i.test(normalized)) {
        const targetTable = extractTableName(normalized, 'UPDATE', targetDatabase);
        backfillTables.add(targetTable);
        const referencePattern = /\b(?:FROM|JOIN)\s+(?:(?:`([^`]+)`|([A-Za-z0-9_$]+))\s*\.\s*)?(?:`([^`]+)`|([A-Za-z0-9_$]+))/gi;
        for (const match of normalized.matchAll(referencePattern)) {
          const schema = match[1] ?? match[2];
          const table = match[3] ?? match[4];
          if (schema && schema.toLowerCase() !== targetDatabase.toLowerCase()) {
            throw migrationError('MIGRATION_PRIVILEGES_UNSUPPORTED');
          }
          backfillReadTables.add(table.toLowerCase());
        }
      } else if (/^(?:CREATE|ALTER|DROP|TRUNCATE|DELETE|INSERT|REPLACE)\b/i.test(normalized)) {
        throw migrationError('MIGRATION_PRIVILEGES_UNSUPPORTED');
      }
    }
  }

  for (const table of migrationTables) {
    const privileges = tablePrivileges.get(table) ?? new Set();
    privileges.add('ALTER');
    privileges.add('CREATE');
    privileges.add('INSERT');
    tablePrivileges.set(table, privileges);
  }

  for (const table of backfillTables) {
    const privileges = tablePrivileges.get(table) ?? new Set();
    privileges.add('SELECT');
    privileges.add('UPDATE');
    tablePrivileges.set(table, privileges);
  }
  for (const table of backfillReadTables) {
    const privileges = tablePrivileges.get(table) ?? new Set();
    privileges.add('SELECT');
    tablePrivileges.set(table, privileges);
  }

  return Object.freeze({
    database: Object.freeze([...databasePrivileges].sort()),
    tables: Object.freeze(Object.fromEntries([...tablePrivileges]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([table, privileges]) => [table, Object.freeze([...privileges].sort())]))),
  });
}

function unquoteIdentifier(value) {
  const trimmed = String(value).trim();
  if (trimmed.startsWith('`') && trimmed.endsWith('`')) return trimmed.slice(1, -1).replaceAll('``', '`');
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1).replaceAll("''", "'");
  return trimmed;
}

function parseGrantScope(rawScope) {
  const match = /^(\s*(?:`(?:``|[^`])+`|[A-Za-z0-9_$*]+))\s*\.\s*(\s*(?:`(?:``|[^`])+`|[A-Za-z0-9_$*]+))\s*$/.exec(rawScope);
  if (!match) throw migrationError('MIGRATION_GRANTS_UNSUPPORTED');
  return { database: unquoteIdentifier(match[1]), table: unquoteIdentifier(match[2]) };
}

export function parseDirectMigrationGrants(grantRows) {
  if (!Array.isArray(grantRows) || grantRows.length === 0) throw migrationError('MIGRATION_GRANTS_UNSUPPORTED');
  const grants = [];
  for (const row of grantRows) {
    const statement = typeof row === 'string' ? row : Object.values(row ?? {})[0];
    if (typeof statement !== 'string' || /^\s*REVOKE\b/i.test(statement)
      || /\bWITH\s+GRANT\s+OPTION\b/i.test(statement)) {
      throw migrationError('MIGRATION_GRANTS_UNSUPPORTED');
    }
    const match = /^\s*GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+.+$/i.exec(statement);
    if (!match) throw migrationError('MIGRATION_GRANTS_UNSUPPORTED');
    const privileges = match[1].split(',').map((value) => value.trim().replace(/\s+\(.+\)$/, '').toUpperCase());
    const scope = parseGrantScope(match[2]);
    grants.push(Object.freeze({ privileges: Object.freeze(privileges), ...scope }));
  }
  return Object.freeze(grants);
}

function grantCoversScope(grant, database, table) {
  if (grant.database === '*') return true;
  if (grant.database.toLowerCase() !== database.toLowerCase()) return false;
  if (table === null) return grant.table === '*';
  return grant.table === '*' || grant.table.toLowerCase() === table.toLowerCase();
}

export function findMissingMigrationPrivileges(grants, targetDatabase, requirements) {
  const missing = [];
  const has = (privilege, table = null) => grants.some((grant) => (
    (grant.privileges.includes(privilege) || grant.privileges.includes('ALL PRIVILEGES'))
    && grantCoversScope(grant, targetDatabase, table)
  ));

  for (const privilege of requirements.database) {
    if (!has(privilege)) missing.push(`${targetDatabase}.*:${privilege}`);
  }
  for (const [table, privileges] of Object.entries(requirements.tables)) {
    for (const privilege of privileges) {
      if (!has(privilege, table)) missing.push(`${targetDatabase}.${table}:${privilege}`);
    }
  }
  return Object.freeze(missing);
}

export function assertMigrationGrantsLeastPrivilege(grants, migrations, targetDatabase) {
  const requirements = collectMigrationPrivilegeRequirements(migrations, targetDatabase);
  const plannedTables = new Set(Object.keys(requirements.tables));
  const allowedDatabasePrivileges = new Set(['CREATE', 'REFERENCES']);
  const allowedTablePrivileges = new Set(['CREATE', 'ALTER', 'INSERT', 'SELECT', 'UPDATE']);

  for (const grant of grants) {
    const privileges = grant.privileges;
    if (grant.database === '*') {
      if (grant.table !== '*' || privileges.some((privilege) => privilege !== 'USAGE')) {
        throw migrationError('MIGRATION_GRANTS_EXCESSIVE');
      }
      continue;
    }
    if (!ALLOWED_MIGRATION_DATABASES.includes(grant.database.toLowerCase())) {
      throw migrationError('MIGRATION_GRANTS_EXCESSIVE');
    }
    if (grant.table === '*') {
      if (privileges.some((privilege) => !allowedDatabasePrivileges.has(privilege))) {
        throw migrationError('MIGRATION_GRANTS_EXCESSIVE');
      }
      continue;
    }
    if (!plannedTables.has(grant.table.toLowerCase())
      || privileges.some((privilege) => !allowedTablePrivileges.has(privilege))) {
      throw migrationError('MIGRATION_GRANTS_EXCESSIVE');
    }
    const requiredForTable = new Set([...(requirements.tables[grant.table.toLowerCase()] ?? []), 'CREATE']);
    if (privileges.some((privilege) => !requiredForTable.has(privilege))) {
      throw migrationError('MIGRATION_GRANTS_EXCESSIVE');
    }
  }
}

async function verifyConnectedIdentityAndGrants(conn, targetDatabase, migrations) {
  let identityRows;
  try {
    [identityRows] = await conn.query('SELECT DATABASE() AS databaseName, CURRENT_USER() AS currentUser');
  } catch {
    throw migrationError('MIGRATION_PREFLIGHT_FAILED');
  }
  const identity = identityRows?.[0];
  if (identity?.databaseName !== targetDatabase) throw migrationError('MIGRATION_DATABASE_IDENTITY_MISMATCH');
  if (String(identity?.currentUser ?? '').toLowerCase() !== `${MIGRATION_ACCOUNT}@localhost`) {
    throw migrationError('MIGRATION_ACCOUNT_IDENTITY_MISMATCH');
  }

  let grantRows;
  try {
    [grantRows] = await conn.query('SHOW GRANTS');
  } catch {
    throw migrationError('MIGRATION_PREFLIGHT_FAILED');
  }
  const grants = parseDirectMigrationGrants(grantRows);
  const requirements = collectMigrationPrivilegeRequirements(migrations, targetDatabase);
  assertMigrationGrantsLeastPrivilege(grants, migrations, targetDatabase);
  const missing = findMissingMigrationPrivileges(grants, targetDatabase, requirements);
  if (missing.length > 0) {
    const error = migrationError('MIGRATION_GRANTS_INSUFFICIENT');
    error.missingPrivileges = missing;
    throw error;
  }
}

export function renderMigrationPlan(profileResult, targetDatabase) {
  const { profile, plan, profileSha256, approved } = profileResult;
  const lines = [
    `Migration plan for ${targetDatabase}, profile ${profile.id}@${profile.version} (offline; no database connection opened)`,
    `Profile status: ${profile.status}${approved ? '' : ' — APPLY DISABLED pending owner approval'}`,
    `Profile SHA-256: ${profileSha256}`,
    `Profile migrations: ${plan.migrations.length}; manifest entries: ${plan.entries.length}; ACTIVE outside profile: ${plan.entries.filter((entry) => entry.kind === 'migration' && entry.status === 'ACTIVE' && !profile.migrationIds.includes(entry.id)).length}`,
    'Ledger state: NOT READ in plan mode.',
    approved
      ? 'Would run after apply-time identity, TLS, grants, ledger and lock preflight:'
      : 'Candidate sequence only; no migration can run until the owner approves this exact profile SHA-256:',
  ];
  for (const migration of plan.migrations) lines.push(`  APPLY ${migration.version} (${migration.statements.length} statements)`);
  const nonActive = plan.entries.filter((entry) => entry.kind !== 'migration' || entry.status !== 'ACTIVE'
    || !profile.migrationIds.includes(entry.id));
  if (nonActive.length > 0) {
    lines.push('Outside this profile or not executable:');
    for (const entry of nonActive) {
      const status = entry.kind === 'migration' && entry.status === 'ACTIVE' ? 'EXCLUDED_FROM_PROFILE' : entry.status;
      lines.push(`  ${status} ${entry.id}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export const MIGRATION_CLI_USAGE = [
  'Usage:',
  '  npm run db:migrate -- --profile g5-foundation --database learnloop_dev',
  '  npm run db:migrate -- --profile g5-foundation --database learnloop_test',
  '  npm run db:migrate:apply -- --profile g5-foundation --database learnloop_test --apply --confirm-database learnloop_test',
  '',
  'A named profile is mandatory; the full ACTIVE set is never selected implicitly. Plan mode',
  'is the default and never opens a database connection. Apply refuses profiles not explicitly',
  'owner-approved for the displayed profile SHA-256. Apply is forward-only and',
  'requires the exact database confirmation, local MySQL80_2 endpoint, strict TLS, the dedicated',
  'learnloop_migrator account, matching CURRENT_USER()/DATABASE(), and complete direct grants.',
  'MySQL DDL is not atomic; after any DDL failure stop and have an operator inspect the schema',
  'and ledger before retrying. This command never runs seeds or destructive DDL.',
  '',
].join('\n');

export async function runMigrationCli(argv, {
  env = process.env,
  migrationsDir = DEFAULT_MIGRATIONS_DIRECTORY,
  loadPlan = loadMigrationPlan,
  loadProfiles = loadMigrationProfileRegistry,
  migrationRunner = runMigrations,
  gatewayFactory = createDbGateway,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const write = (stream, value) => stream.write(value);
  let args;
  try {
    args = parseMigrationArguments(argv);
  } catch (error) {
    write(stderr, `${error.code ?? 'MIGRATION_ARGS_INVALID'}: ${SAFE_FAILURES[error.code] ?? 'Invalid command arguments.'}\n`);
    return 2;
  }
  if (args.help) {
    write(stdout, MIGRATION_CLI_USAGE);
    return 0;
  }

  let plan;
  let profileResult;
  try {
    const registry = await loadProfiles(migrationsDir);
    const manifestFile = getMigrationProfileManifestFile(registry, args.profile);
    const manifestHashes = getMigrationManifestHashes(registry);
    plan = await loadPlan(migrationsDir, { manifestFile, expectedManifestSha256ByFile: manifestHashes });
    if (!plan.readiness?.allowed) throw migrationError(plan.readiness?.code ?? 'MIGRATION_PLAN_INVALID');
    const manifestPlans = { [manifestFile]: plan };
    const profileRecord = registry.profiles.find((candidate) => candidate?.id === args.profile);
    if (profileRecord?.baseProfile) {
      const baseManifestFile = getMigrationProfileManifestFile(registry, profileRecord.baseProfile.id);
      if (!Object.hasOwn(manifestPlans, baseManifestFile)) {
        manifestPlans[baseManifestFile] = await loadPlan(migrationsDir, {
          manifestFile: baseManifestFile,
          expectedManifestSha256ByFile: manifestHashes,
        });
      }
    }
    profileResult = resolveMigrationProfile(registry, args.profile, plan, { manifestPlans });
  } catch (error) {
    write(stderr, `${error.code ?? 'MIGRATION_PLAN_FAILED'}: ${SAFE_FAILURES[error.code] ?? 'Migration manifest, profile, checksum, marker, or dependency preflight failed.'}\n`);
    return 3;
  }

  if (!args.apply) {
    write(stdout, renderMigrationPlan(profileResult, args.database));
    return 0;
  }

  if (!profileResult.approved) {
    write(stderr, `MIGRATION_PROFILE_NOT_APPROVED: ${SAFE_FAILURES.MIGRATION_PROFILE_NOT_APPROVED}\n`);
    return 4;
  }

  let config;
  try {
    config = validateMigrationEnvironment(env, args.database);
  } catch (error) {
    write(stderr, `${error.code ?? 'MIGRATION_ENV_INVALID'}: ${SAFE_FAILURES[error.code] ?? 'Migration environment is invalid.'}\n`);
    return 4;
  }

  let gateway;
  let outcomeCode = 0;
  try {
    gateway = gatewayFactory({ config });
    const guardedGateway = Object.freeze({
      withConnection: (callback) => gateway.withConnection(async (conn) => {
        await verifyPinnedServer(conn, config);
        await verifyConnectedIdentityAndGrants(conn, args.database, profileResult.plan.migrations);
        return callback(conn);
      }),
    });
    const result = await migrationRunner({
      migrationsDir,
      profileId: profileResult.profile.id,
      dbGateway: guardedGateway,
      appEnv: config.APP_ENV,
      nodeEnv: config.NODE_ENV,
      databaseName: args.database,
    });
    const alreadyApplied = result.alreadyAppliedVersions ?? [];
    write(stdout, `Migration apply finished for ${args.database}, profile ${profileResult.profile.id}@${profileResult.profile.version}.\n`);
    write(stdout, `Newly applied: ${result.appliedVersions.length ? result.appliedVersions.join(', ') : 'none'}.\n`);
    write(stdout, `Already applied and checksum-verified: ${alreadyApplied.length ? alreadyApplied.join(', ') : 'none reported'}.\n`);
    write(stdout, `Non-executable markers: ${result.blockedFiles.length ? result.blockedFiles.join(', ') : 'none'}.\n`);
  } catch (error) {
    outcomeCode = 5;
    const code = error.code ?? 'MIGRATION_PREFLIGHT_FAILED';
    const safeMessage = SAFE_FAILURES[code] ?? 'Apply failed; sensitive database details were suppressed.';
    const migrationContext = error.migrationVersion && /^\d{3}[a-z]?_[a-z0-9_-]+$/.test(error.migrationVersion)
      ? ` Migration: ${error.migrationVersion}${Number.isInteger(error.statementIndex) ? `, statement ${error.statementIndex}` : ''}.`
      : '';
    const missing = code === 'MIGRATION_GRANTS_INSUFFICIENT' && Array.isArray(error.missingPrivileges)
      ? ` Missing: ${error.missingPrivileges.join(', ')}.`
      : '';
    let driverDiag = '';
    if ((code === 'MIGRATION_STATEMENT_FAILED' || code === 'MIGRATION_LEDGER_WRITE_FAILED') && error.cause && typeof error.cause === 'object') {
      const parts = [];
      if (typeof error.cause.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.cause.code)) {
        parts.push(`code=${error.cause.code}`);
      }
      if (Number.isInteger(error.cause.errno) && error.cause.errno > 0 && error.cause.errno < 100000) {
        parts.push(`errno=${error.cause.errno}`);
      }
      if (typeof error.cause.sqlState === 'string' && /^[A-Z0-9]{5}$/.test(error.cause.sqlState)) {
        parts.push(`sqlState=${error.cause.sqlState}`);
      }
      if (parts.length > 0) {
        driverDiag = ` Driver: ${parts.join(', ')}.`;
      }
    }
    write(stderr, `${code}: ${safeMessage}${migrationContext}${driverDiag}${missing}\n`);
  } finally {
    if (gateway && typeof gateway.close === 'function') {
      try {
        await gateway.close();
      } catch {
        write(stderr, 'MIGRATION_GATEWAY_CLOSE_FAILED: The database pool did not confirm clean shutdown; inspect operator evidence before acceptance.\n');
        outcomeCode = 6;
      }
    }
  }
  return outcomeCode;
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  runMigrationCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  }).catch(() => {
    process.stderr.write('MIGRATION_CLI_FAILED: Migration command failed safely.\n');
    process.exitCode = 1;
  });
}
