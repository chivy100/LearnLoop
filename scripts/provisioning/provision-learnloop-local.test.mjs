import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeMigrationChecksum, loadMigrationPlan } from '../../backend/src/db/migrator.js';
import { parseEnv } from '../../backend/src/config/env.js';
import { validateMigrationEnvironment } from '../../backend/src/cli/migrate.js';
import {
  migrationExecutionPolicy,
  inspectMigrationPlan,
  phaseBGrantDecision,
  privilegesToGrant,
  publicProvisioningSummary,
  assertScopedAccountGrants,
  g5TestAppGrantGate,
  confirmationMarkerForPlan,
  createSecretContents,
  existingSecretCredentials,
} from './provision-learnloop-local.mjs';

const manifest = JSON.parse(fs.readFileSync(new URL('./learnloop-grant-matrix.json', import.meta.url), 'utf8'));

test('G5 Test app manifest contains only the ten approved table scopes and no DDL', () => {
  const tables = Object.values(manifest.app.testProfileGroups).flat();
  assert.equal(tables.length, 10);
  assert.equal(new Set(tables).size, tables.length);
  assert.ok(manifest.app.neverGrant.includes('CREATE'));
  assert.ok(tables.every((table) => table !== 'schema_migrations'));
  const assignmentCounts = {
    SELECT_INSERT_UPDATE_DELETE: 4,
    SELECT_INSERT_UPDATE: 3,
    INSERT: 1,
    SELECT_INSERT_DELETE: 3,
    SELECT_INSERT: 2,
  };
  const assignmentTotal = Object.entries(manifest.app.testProfileGroups)
    .reduce((sum, [group, groupTables]) => sum + assignmentCounts[group] * groupTables.length, 0);
  assert.equal(assignmentTotal, 30);
  const devTables = Object.values(manifest.app.devProfileGroups).flat();
  assert.equal(devTables.length, 10);
  assert.equal(new Set(devTables).size, devTables.length);
  assert.ok(!devTables.includes('schema_migrations'));
  const devPrivilegeAssignments = Object.entries(manifest.app.devProfileGroups)
    .reduce((sum, [group, groupTables]) => sum + ({ SELECT: 1, INSERT: 1, SELECT_INSERT_UPDATE: 3 })[group] * groupTables.length, 0);
  assert.equal(devPrivilegeAssignments, 24);
  assert.ok(Object.entries(manifest.app.devProfileGroups).every(([group]) => !group.includes('DELETE')));
  assert.equal(manifest.app.devProfileStatus, 'SOURCE_DERIVED_PENDING_TEST_GATES_AND_DEV_RUNTIME_VERIFICATION');
  assert.equal(manifest.app.legacyDevGrant.automaticRevoke, false);
});

test('migration grant matrix exactly maps 31 reviewed table scopes and holds Dev table grants', () => {
  const groups = manifest.migrator.profileTableGroups;
  const tables = Object.values(groups).flat();
  assert.equal(tables.length, 31);
  assert.equal(new Set(tables).size, 31);
  assert.equal(groups.CREATE_ALTER_INSERT_SELECT_UPDATE.length, 30);
  assert.ok(groups.CREATE_ALTER_INSERT_SELECT_UPDATE.includes('schema_migrations'));
  assert.deepEqual(groups.CREATE_SELECT, ['users']);
  assert.match(manifest.migrator.devTableGrantGate, /Test Apply, Test postflight/);
});

test('Test app grant execution requires explicit postflight attestation marker', () => {
  assert.equal(confirmationMarkerForPlan({ grants: { app: [{ schema: 'learnloop_test', status: 'PENDING' }] } }), 'PROVISION LEARNLOOP LOCAL');
  assert.equal(confirmationMarkerForPlan({ grants: { app: [{ schema: 'learnloop_test', status: 'APPLY' }] } }), 'PROVISION LEARNLOOP LOCAL; TEST G5 POSTFLIGHT VERIFIED');
});

test('table missing from schema is PENDING and must not issue a table GRANT', () => {
  const decision = phaseBGrantDecision({
    schema: 'learnloop_dev', table: 'credentials', batch: '001', exists: false,
    batchApplied: false,
    sqlBatches: ['000', '001'], blockedBatches: [],
  });
  assert.equal(decision.status, 'PENDING');
  assert.match(decision.reason, /does not exist/);
});

test('existing eligible table receives only its manifest privilege set', () => {
  const decision = phaseBGrantDecision({
    schema: 'learnloop_dev', table: 'credentials', batch: '001', exists: true,
    batchApplied: true,
    sqlBatches: ['000', '001'], blockedBatches: [],
  });
  assert.equal(decision.status, 'APPLY');
  const requested = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
  assert.deepEqual(privilegesToGrant([], requested), requested);
  assert.ok(!requested.includes('CREATE'));
});

test('migrator scope accepts the reviewed profile package and rejects overbroad privileges', () => {
  assertScopedAccountGrants([
    'GRANT USAGE ON *.* TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, REFERENCES ON `learnloop_test`.* TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, ALTER, INSERT, SELECT, UPDATE ON `learnloop_test`.`schema_migrations` TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, SELECT ON `learnloop_test`.`users` TO `learnloop_migrator`@`localhost`',
  ], 'learnloop_migrator', ['learnloop_dev', 'learnloop_test']);
  assert.throws(() => assertScopedAccountGrants([
    'GRANT DROP ON `learnloop_test`.`users` TO `learnloop_migrator`@`localhost`',
  ], 'learnloop_migrator', ['learnloop_dev', 'learnloop_test']), (error) => error.code === 'EXISTING_MIGRATOR_GRANT_OUT_OF_SCOPE');
});

test('app recognizes only the exact legacy Dev grant, preserves it pending transition, and checks schema-specific table packages', () => {
  const legacy = assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE, DELETE ON `learnloop_dev`.* TO `learnloop_app`@`localhost`',
  ], 'learnloop_app', ['learnloop_dev', 'learnloop_test']);
  assert.deepEqual(legacy, { legacyDevSchemaWideDml: true });
  assert.throws(() => assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE ON `learnloop_dev`.* TO `learnloop_app`@`localhost`',
  ], 'learnloop_app', ['learnloop_dev', 'learnloop_test']), (error) => error.code === 'EXISTING_APP_DDL_GRANT');
  assert.deepEqual(assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE ON `learnloop_dev`.`platform_role_grants` TO `learnloop_app`@`localhost`',
    'GRANT SELECT ON `learnloop_dev`.`organizations` TO `learnloop_app`@`localhost`',
  ], 'learnloop_app', ['learnloop_dev', 'learnloop_test']), { legacyDevSchemaWideDml: false });
  assert.throws(() => assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE ON `learnloop_dev`.`market_reports` TO `learnloop_app`@`localhost`',
  ], 'learnloop_app', ['learnloop_dev', 'learnloop_test']), (error) => error.code === 'EXISTING_APP_SCOPE_UNEXPECTED');
  assert.throws(() => assertScopedAccountGrants([
    'GRANT SELECT, INSERT, UPDATE, DELETE ON `learnloop_dev`.`credentials` TO `learnloop_app`@`localhost`',
  ], 'learnloop_app', ['learnloop_dev', 'learnloop_test']), (error) => error.code === 'EXISTING_APP_PRIVILEGE_UNEXPECTED');
});

test('Test app grant gate rejects a partial Apply and accepts only the exact fully applied G5 ledger/schema metrics', async () => {
  const plan = await inspectMigrationPlan();
  const profile = plan.g5Profile;
  assert.ok(profile);
  const completeLedger = profile.migrationIds.map((version) => ({
    version, status: 'applied', checksumSha256: profile.migrationChecksums[version],
  }));
  const partial = {
    name: 'learnloop_test', migrations: completeLedger.slice(0, 2), tableCount: 19,
    foreignKeyCount: 36, uniqueDefinitionCount: 15, poDb01CompliantTableCount: 6,
    tables: ['users', 'credentials'],
  };
  assert.equal(g5TestAppGrantGate(partial, plan).ready, false);

  const requiredTables = Object.values(manifest.app.testProfileGroups).flat();
  const complete = {
    ...partial, migrations: completeLedger, tableCount: 55, foreignKeyCount: 126,
    uniqueDefinitionCount: 45, poDb01CompliantTableCount: 55,
    tables: [...requiredTables, ...Array.from({ length: 45 }, (_, index) => `synthetic_table_${index}`)],
  };
  // Real g5-foundation@2 is PO_APPROVED -> passes gate on complete metrics, fails closed on partial/dev.
  assert.deepEqual(g5TestAppGrantGate(complete, plan), {
    ready: true, reason: 'Approved Test profile ledger and required schema metadata match.',
  });
  assert.equal(g5TestAppGrantGate(partial, plan).ready, false);
  assert.equal(g5TestAppGrantGate({ ...complete, name: 'learnloop_dev' }, plan).ready, false);
  const pendingPlan = {
    ...plan,
    g5Profile: { ...profile, status: 'PENDING_PO_APPROVAL', approved: false },
  };
  assert.equal(g5TestAppGrantGate(complete, pendingPlan).ready, false);
});

test('blocked migration tables remain PENDING even if a table is found', () => {
  for (const batch of ['003', '004b', '007']) {
    const decision = phaseBGrantDecision({
      schema: 'learnloop_dev', table: 'conditional_table', batch, exists: true,
      batchApplied: true,
      sqlBatches: ['000', '001', '002', '004', '005', '006', '008'], blockedBatches: [batch],
    });
    assert.equal(decision.status, 'PENDING');
  }
});

test('existing table remains PENDING until its owning migration is recorded applied', () => {
  const decision = phaseBGrantDecision({
    schema: 'learnloop_dev', table: 'credentials', batch: '001', exists: true,
    batchApplied: false, sqlBatches: ['000', '001'], blockedBatches: [],
  });
  assert.equal(decision.status, 'PENDING');
  assert.match(decision.reason, /not recorded as applied/);
});

test('retry computes only missing privileges and never revokes existing grants', () => {
  assert.deepEqual(privilegesToGrant(['SELECT', 'INSERT'], ['SELECT', 'INSERT']), []);
  assert.deepEqual(privilegesToGrant(['SELECT'], ['SELECT', 'INSERT']), ['INSERT']);
});

test('selection-aware runner readiness allows active migrations independent of an unrelated marker', async (t) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'll-provision-plan-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const sql = {
    '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n',
    '001_selected.sql': 'CREATE TABLE selected_table (id INT PRIMARY KEY);\n',
  };
  for (const [filename, contents] of Object.entries(sql)) await fsp.writeFile(path.join(directory, filename), contents);
  await fsp.writeFile(path.join(directory, '003_unrelated.BLOCKED.txt'), 'STATUS: BLOCKED\n\nExecution boundary:\n');
  const entries = [
    { id: '000_schema_migrations', kind: 'migration', file: '000_schema_migrations.sql', status: 'ACTIVE', sha256: computeMigrationChecksum(sql['000_schema_migrations.sql']), dependsOn: [] },
    { id: '001_selected', kind: 'migration', file: '001_selected.sql', status: 'ACTIVE', sha256: computeMigrationChecksum(sql['001_selected.sql']), dependsOn: ['000_schema_migrations'] },
    { id: '003_unrelated', kind: 'marker', file: '003_unrelated.BLOCKED.txt', status: 'NOT_SELECTED_FOR_V1', sha256: null, dependsOn: [] },
  ];
  await fsp.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ schemaVersion: 1, entries }));

  const plan = await loadMigrationPlan(directory);
  assert.equal(plan.allMigrations.length, 2);
  assert.equal(plan.migrations.length, 2);
  assert.deepEqual(migrationExecutionPolicy(plan), {
    runnerAllowsExecution: true,
    runnerReadiness: 'READY',
    runnerApprovedPrefix: ['000_schema_migrations', '001_selected'],
    executionByBundle: false,
  });
});

test('provisioning readiness fails closed when an ACTIVE migration depends on a blocked marker', async (t) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'll-provision-blocked-plan-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const sql = {
    '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n',
    '001_selected.sql': 'CREATE TABLE selected_table (id INT PRIMARY KEY);\n',
    '004_dependent.sql': 'CREATE TABLE dependent_table (id INT PRIMARY KEY);\n',
  };
  for (const [filename, contents] of Object.entries(sql)) await fsp.writeFile(path.join(directory, filename), contents);
  await fsp.writeFile(path.join(directory, '003_blocked.BLOCKED.txt'), 'STATUS: BLOCKED\n\nExecution boundary:\n');
  const entries = [
    { id: '000_schema_migrations', kind: 'migration', file: '000_schema_migrations.sql', status: 'ACTIVE', sha256: computeMigrationChecksum(sql['000_schema_migrations.sql']), dependsOn: [] },
    { id: '001_selected', kind: 'migration', file: '001_selected.sql', status: 'ACTIVE', sha256: computeMigrationChecksum(sql['001_selected.sql']), dependsOn: ['000_schema_migrations'] },
    { id: '003_blocked', kind: 'marker', file: '003_blocked.BLOCKED.txt', status: 'NOT_SELECTED_FOR_V1', sha256: null, dependsOn: ['001_selected'] },
    { id: '004_dependent', kind: 'migration', file: '004_dependent.sql', status: 'ACTIVE', sha256: computeMigrationChecksum(sql['004_dependent.sql']), dependsOn: ['001_selected', '003_blocked'] },
  ];
  await fsp.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ schemaVersion: 1, entries }));
  await assert.rejects(() => inspectMigrationPlan(directory), (error) => error.code === 'BLOCKED_MIGRATION_DEPENDENCY');
});

test('provisioning inventory maps selected tables to migration 010 and reports the active plan without executing it', async () => {
  const plan = await inspectMigrationPlan();
  assert.equal(plan.sql.length, 9);
  assert.equal(plan.sqlBatches.length, 9);
  assert.equal(plan.versions.length, 9);
  assert.equal(plan.runnerAllowsExecution, true);
  assert.equal(plan.runnerReadiness, 'READY');
  assert.deepEqual(plan.runnerApprovedPrefix, plan.versions);
  assert.equal(plan.tableBatches.skill_check_attempts, '010');
  assert.equal(plan.tableBatches.aggregate_snapshots, '010');
  assert.equal(plan.blockedBatches.includes('003'), true);
  assert.equal(plan.blockedBatches.includes('004b'), true);
  assert.equal(plan.blockedBatches.includes('007'), true);
  assert.equal(plan.executionByBundle, false);
  assert.equal(Object.keys(plan.alterTables).length, 32);
  assert.equal(plan.alterTables.schema_migrations, '009');
  assert.equal(plan.alterTables.cohorts, '010');
  assert.equal(plan.g5Profile.version, 2);
  assert.equal(plan.g5Profile.status, 'PO_APPROVED');
  assert.equal(plan.g5Profile.approved, true);
  assert.equal(plan.g5Profile.profileSha256, '39bd766c19af5eb51f69ab8ced2eedfa7de950fcc99f0efc720919d8ee4d9862');
});

test('console summary omits supplied secret fields', () => {
  const sentinel = 'SECRET_OUTPUT_SENTINEL_DO_NOT_PRINT';
  const report = {
    status: 'FOUNDATION_PROVISIONED_GRANTS_PENDING',
    schemas: [{ name: 'learnloop_dev', status: 'created', password: sentinel }],
    accounts: [{ name: 'learnloop_app', host: 'localhost', status: 'created', password: sentinel }],
    grants: { migrator: { pending: [{}] }, app: { applied: [], pending: [{}] } },
  };
  const output = JSON.stringify(publicProvisioningSummary(report, 'logs/report.json'));
  assert.doesNotMatch(output, new RegExp(sentinel));
  assert.match(output, /FOUNDATION_PROVISIONED_GRANTS_PENDING/);
});

test('helper source contains no migration execution call or bypass override', () => {
  const source = fs.readFileSync(new URL('./provision-learnloop-local.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\brunMigrations\s*\(/);
  assert.doesNotMatch(source, /allowPartialWithBlockedDependencies\s*:\s*true/);
});

test('provisioning preflight shares canonical fail-closed validation and never executes migrations', async () => {
  const source = fs.readFileSync(new URL('./provision-learnloop-local.mjs', import.meta.url), 'utf8');
  assert.match(source, /loadMigrationPlan\(dir\)/);
  assert.match(source, /migrationExecutionPolicy\(loaded\)/);
  assert.doesNotMatch(source, /\brunMigrations\s*\(/);
  const plan = await loadMigrationPlan(new URL('../../db/migrations/', import.meta.url));
  assert.equal(plan.readiness.allowed, true);
  assert.equal(plan.migrations.length, 9);
  assert.equal(migrationExecutionPolicy(plan).executionByBundle, false);
});

function parseDotEnv(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return env;
}

test('createSecretContents emits valid runtime, test, and canonical migrator env contracts with strict TLS', async () => {
  const tlsEnv = { MYSQL_SSL_CA: 'C:/synthetic/ca-cert.pem', MYSQL_TLS_SERVER_NAME: 'ChivasV' };
  const creds = { appSecret: 'synthetic-app-secret-only', migratorSecret: 'synthetic-mig-secret-only' };
  const contents = await createSecretContents('localhost', creds, { env: tlsEnv });

  const runtimeParsed = parseEnv(parseDotEnv(contents.runtime));
  assert.equal(runtimeParsed.MYSQL_USER, 'learnloop_app');
  assert.equal(runtimeParsed.MYSQL_DATABASE, 'learnloop_dev');
  assert.equal(runtimeParsed.MYSQL_SSL_CA, 'C:/synthetic/ca-cert.pem');
  assert.equal(runtimeParsed.MYSQL_TLS_SERVER_NAME, 'ChivasV');

  const testParsed = parseEnv(parseDotEnv(contents.test));
  assert.equal(testParsed.MYSQL_USER, 'learnloop_app');
  assert.equal(testParsed.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(testParsed.MYSQL_SSL_CA, 'C:/synthetic/ca-cert.pem');
  assert.equal(testParsed.MYSQL_TLS_SERVER_NAME, 'ChivasV');

  const migratorEnv = parseDotEnv(contents.migrator);
  assert.equal(migratorEnv.MYSQL_USER, undefined);
  assert.equal(migratorEnv.MYSQL_PASSWORD, undefined);
  const migParsed = validateMigrationEnvironment(migratorEnv, 'learnloop_test');
  assert.equal(migParsed.MYSQL_USER, 'learnloop_migrator');
  assert.equal(migParsed.MYSQL_SSL_CA, 'C:/synthetic/ca-cert.pem');
  assert.equal(migParsed.MYSQL_TLS_SERVER_NAME, 'ChivasV');

  // Missing, placeholder, or IP TLS configuration fails closed
  for (const badEnv of [
    {},
    { MYSQL_SSL_CA: '', MYSQL_TLS_SERVER_NAME: 'ChivasV' },
    { MYSQL_SSL_CA: 'REPLACE_WITH_LOCAL_MYSQL_CA_PEM_PATH', MYSQL_TLS_SERVER_NAME: 'ChivasV' },
    { MYSQL_SSL_CA: 'C:/synthetic/ca-cert.pem', MYSQL_TLS_SERVER_NAME: '127.0.0.1' },
  ]) {
    await assert.rejects(
      () => createSecretContents('localhost', creds, { env: badEnv }),
      (err) => err.code === 'TLS_CONFIG_REQUIRED',
    );
  }
});

test('existingSecretCredentials preserves passwords, rejects partial sets, TLS drift, and legacy migrator keys', async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'll-env-set-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const secretPaths = {
    runtime: path.join(dir, '.env'),
    test: path.join(dir, '.env.test'),
    migrator: path.join(dir, '.env.migrator'),
  };
  const tlsEnv = { MYSQL_SSL_CA: 'C:/synthetic/new-ca.pem', MYSQL_TLS_SERVER_NAME: 'ChivasV' };
  const creds = { appSecret: 'keep-this-app-secret', migratorSecret: 'keep-this-mig-secret' };

  // All 3 missing -> null (fresh provisioning path)
  assert.equal(await existingSecretCredentials({ secretPaths, env: tlsEnv }), null);

  // Write valid canonical 3-file set -> preserves exact passwords without regenerating
  const contents = await createSecretContents('localhost', creds, { env: tlsEnv });
  await fsp.writeFile(secretPaths.runtime, contents.runtime, 'utf8');
  await fsp.writeFile(secretPaths.test, contents.test, 'utf8');
  await fsp.writeFile(secretPaths.migrator, contents.migrator, 'utf8');
  const loaded = await existingSecretCredentials({ secretPaths, env: tlsEnv });
  assert.deepEqual(loaded, creds);

  // TLS mismatch in .env.test -> fails closed without rotating credentials
  const oldCaTest = contents.test.replace('C:/synthetic/new-ca.pem', 'C:/synthetic/old-ca.pem');
  await fsp.writeFile(secretPaths.test, oldCaTest, 'utf8');
  await assert.rejects(
    () => existingSecretCredentials({ secretPaths, env: tlsEnv }),
    (err) => err.code === 'SECRET_SET_TLS_MISMATCH',
  );
  await fsp.writeFile(secretPaths.test, contents.test, 'utf8');

  // Legacy .env.migrator using MYSQL_USER/MYSQL_PASSWORD -> explicit contract mismatch
  await fsp.writeFile(
    secretPaths.migrator,
    'MYSQL_HOST=127.0.0.1\r\nMYSQL_PORT=3307\r\nMYSQL_USER=learnloop_migrator\r\nMYSQL_PASSWORD=keep-this-mig-secret\r\nMYSQL_DATABASE=learnloop_test\r\n',
    'utf8',
  );
  await assert.rejects(
    () => existingSecretCredentials({ secretPaths, env: tlsEnv }),
    (err) => err.code === 'SECRET_SET_MIGRATOR_CONTRACT_MISMATCH',
  );

  // Restore valid migrator file, remove .env.test -> SECRET_SET_PARTIAL
  await fsp.writeFile(secretPaths.migrator, contents.migrator, 'utf8');
  await fsp.rm(secretPaths.test);
  await assert.rejects(
    () => existingSecretCredentials({ secretPaths, env: tlsEnv }),
    (err) => err.code === 'SECRET_SET_PARTIAL',
  );
});
