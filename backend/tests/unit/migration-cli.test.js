import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertMigrationGrantsLeastPrivilege,
  collectMigrationPrivilegeRequirements,
  findMissingMigrationPrivileges,
  parseDirectMigrationGrants,
  parseMigrationArguments,
  renderMigrationPlan,
  runMigrationCli,
  validateMigrationEnvironment,
} from '../../src/cli/migrate.js';
import {
  computeMigrationProfileSha256,
  loadMigrationPlan,
  loadMigrationProfileRegistry,
  resolveMigrationProfile,
} from '../../src/db/migrator.js';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations');
const G5_PROFILE_ID = 'g5-foundation';

function captureStream() {
  let value = '';
  return {
    write(chunk) { value += String(chunk); },
    get value() { return value; },
  };
}

function validEnv(overrides = {}) {
  return {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_DATABASE: 'learnloop_test',
    MYSQL_USER: 'learnloop_app',
    MYSQL_MIGRATOR_USER: 'learnloop_migrator',
    MYSQL_MIGRATOR_PASSWORD: 'synthetic-test-secret',
    MYSQL_SSL_CA: 'C:\\synthetic\\public-ca.pem',
    MYSQL_TLS_SERVER_NAME: 'ChivasV',
    ...overrides,
  };
}

function grantsFor(requirements, databaseName = 'learnloop_test') {
  const account = '`learnloop_migrator`@`localhost`';
  const rows = [
    { 'Grants for learnloop_migrator@localhost': 'GRANT USAGE ON *.* TO `learnloop_migrator`@`localhost`' },
    { 'Grants for learnloop_migrator@localhost': `GRANT CREATE, REFERENCES ON \`${databaseName}\`.* TO ${account}` },
  ];
  for (const [table, privileges] of Object.entries(requirements.tables)) {
    rows.push({
      'Grants for learnloop_migrator@localhost': `GRANT ${privileges.join(', ')} ON \`${databaseName}\`.\`${table}\` TO ${account}`,
    });
  }
  return rows;
}

async function approvedProfileRegistry(plan) {
  const registry = structuredClone(await loadMigrationProfileRegistry(MIGRATIONS_DIR));
  const profile = registry.profiles.find((candidate) => candidate.id === G5_PROFILE_ID);
  profile.status = 'PO_APPROVED';
  profile.profileSha256 = computeMigrationProfileSha256(profile);
  profile.approval = {
    authority: 'PO',
    decisionRef: 'SYNTHETIC-CLI-UNIT-TEST-ONLY',
    approvedAt: '2026-01-01T00:00:00.000Z',
    profileSha256: profile.profileSha256,
  };
  resolveMigrationProfile(registry, G5_PROFILE_ID, plan);
  return registry;
}

async function pendingProfileRegistry(plan) {
  const registry = structuredClone(await loadMigrationProfileRegistry(MIGRATIONS_DIR));
  const profile = registry.profiles.find((candidate) => candidate.id === G5_PROFILE_ID);
  profile.status = 'PENDING_PO_APPROVAL';
  profile.approval = null;
  resolveMigrationProfile(registry, G5_PROFILE_ID, plan);
  return registry;
}

function profileArgs(...args) {
  return ['--profile', G5_PROFILE_ID, ...args];
}

test('[PURE UNIT] migration CLI requires explicit allowed target and exact apply confirmation', () => {
  assert.equal(parseMigrationArguments(['--help']).help, true);
  assert.throws(() => parseMigrationArguments([]), (error) => error.code === 'MIGRATION_TARGET_REQUIRED');
  assert.throws(() => parseMigrationArguments(['--database', 'demo_express']), (error) => error.code === 'MIGRATION_TARGET_FORBIDDEN');
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--apply')),
    (error) => error.code === 'MIGRATION_CONFIRMATION_REQUIRED',
  );
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_dev')),
    (error) => error.code === 'MIGRATION_CONFIRMATION_REQUIRED',
  );
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--database', 'learnloop_test')),
    (error) => error.code === 'MIGRATION_ARGS_INVALID',
  );
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--unexpected')),
    (error) => error.code === 'MIGRATION_ARGS_INVALID',
  );
  assert.equal(parseMigrationArguments(profileArgs(
    '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
  )).apply, true);
  assert.throws(
    () => parseMigrationArguments(['--database', 'learnloop_test']),
    (error) => error.code === 'MIGRATION_PROFILE_REQUIRED',
  );
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--all')),
    (error) => error.code === 'MIGRATION_ARGS_INVALID',
  );
  assert.throws(
    () => parseMigrationArguments(profileArgs('--database', 'learnloop_test', '--approve')),
    (error) => error.code === 'MIGRATION_ARGS_INVALID',
  );
});

test('[PURE UNIT] migration environment requires local endpoint, matching environment and dedicated account', () => {
  const config = validateMigrationEnvironment(validEnv(), 'learnloop_test');
  assert.equal(config.MYSQL_USER, 'learnloop_migrator');
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_TLS_SERVER_NAME, 'ChivasV');
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ MYSQL_DATABASE: 'learnloop_dev' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ENV_TARGET_MISMATCH',
  );
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ NODE_ENV: 'development' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ENV_TARGET_MISMATCH',
  );
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ MYSQL_HOST: 'db.example.invalid' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ENDPOINT_NOT_ALLOWED',
  );
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ MYSQL_MIGRATOR_USER: 'learnloop_app' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ACCOUNT_FORBIDDEN',
  );
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ MYSQL_USER: 'learnloop_migrator' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ACCOUNT_FORBIDDEN',
  );
  assert.throws(
    () => validateMigrationEnvironment(validEnv({ MYSQL_TLS_SERVER_NAME: '127.0.0.1' }), 'learnloop_test'),
    (error) => error.code === 'MIGRATION_ENV_INVALID',
  );
});

test('[PURE UNIT] privilege requirements cover migration DDL and ledger access without DROP or broad DML', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const { migrations } = resolveMigrationProfile(registry, G5_PROFILE_ID, plan).plan;
  const requirements = collectMigrationPrivilegeRequirements(migrations, 'learnloop_test');
  assert.deepEqual(requirements.database, ['CREATE', 'REFERENCES']);
  assert.deepEqual(requirements.tables.schema_migrations, ['ALTER', 'CREATE', 'INSERT', 'SELECT', 'UPDATE']);
  assert.ok(Object.keys(requirements.tables).includes('auth_sessions'));
  assert.ok(requirements.tables.schema_migrations.includes('UPDATE'));
  assert.ok(requirements.tables.credentials.includes('UPDATE'));
  assert.deepEqual(requirements.tables.learning_pulses, ['ALTER', 'CREATE', 'INSERT', 'SELECT', 'UPDATE']);
  assert.deepEqual(requirements.tables.users, ['SELECT']);
  assert.equal(Object.keys(requirements.tables).length, 31);
  assert.equal(JSON.stringify(requirements).includes('DROP'), false);
  assert.equal(JSON.stringify(requirements).includes('DELETE'), false);

  const grants = parseDirectMigrationGrants(grantsFor(requirements));
  assert.deepEqual(findMissingMigrationPrivileges(grants, 'learnloop_test', requirements), []);
  assert.doesNotThrow(() => assertMigrationGrantsLeastPrivilege(grants, migrations, 'learnloop_test'));
  assert.throws(
    () => assertMigrationGrantsLeastPrivilege([
      ...grants,
      ...parseDirectMigrationGrants(['GRANT DROP ON `learnloop_test`.* TO `learnloop_migrator`@`localhost`']),
    ], migrations, 'learnloop_test'),
    (error) => error.code === 'MIGRATION_GRANTS_EXCESSIVE',
  );
  assert.throws(
    () => assertMigrationGrantsLeastPrivilege([
      ...grants,
      ...parseDirectMigrationGrants(['GRANT CREATE ON *.* TO `learnloop_migrator`@`localhost`']),
    ], migrations, 'learnloop_test'),
    (error) => error.code === 'MIGRATION_GRANTS_EXCESSIVE',
  );
  assert.throws(
    () => parseDirectMigrationGrants(['GRANT SELECT ON `learnloop_test`.`users` TO `learnloop_migrator`@`localhost` WITH GRANT OPTION']),
    (error) => error.code === 'MIGRATION_GRANTS_UNSUPPORTED',
  );
  const incomplete = parseDirectMigrationGrants([
    'GRANT USAGE ON *.* TO `learnloop_migrator`@`localhost`',
    'GRANT CREATE, REFERENCES ON `learnloop_test`.* TO `learnloop_migrator`@`localhost`',
  ]);
  assert.ok(findMissingMigrationPrivileges(incomplete, 'learnloop_test', requirements).includes('learnloop_test.schema_migrations:SELECT'));
  assert.throws(
    () => parseDirectMigrationGrants(['GRANT `migration_role`@`%` TO `learnloop_migrator`@`localhost`']),
    (error) => error.code === 'MIGRATION_GRANTS_UNSUPPORTED',
  );
});

test('[PURE UNIT] plan output is offline and does not claim ledger status', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const profiles = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const profileResult = resolveMigrationProfile(profiles, G5_PROFILE_ID, plan);
  const output = renderMigrationPlan(profileResult, 'learnloop_test');
  assert.match(output, /offline; no database connection opened/);
  assert.match(output, /Ledger state: NOT READ/);
  assert.match(output, /APPLY 009_po_db_01_forward_compliance/);
  assert.doesNotMatch(output, /APPLY 010_selected_v1_progress_and_proposals/);
  assert.match(output, /Profile status: PO_APPROVED/);
  assert.match(output, /g5-foundation@2/);
  assert.match(output, /NOT_SELECTED_FOR_V1 003_conditional_reference_catalogs/);
});

test('[CLI MOCK] default plan mode never creates a gateway or reads environment credentials', async () => {
  const stdout = captureStream();
  const stderr = captureStream();
  let gatewayCalls = 0;
  const code = await runMigrationCli(profileArgs('--database', 'learnloop_test'), {
    env: {},
    migrationsDir: MIGRATIONS_DIR,
    stdout,
    stderr,
    gatewayFactory() { gatewayCalls += 1; throw new Error('must not create gateway'); },
  });
  assert.equal(code, 0);
  assert.equal(gatewayCalls, 0);
  assert.equal(stderr.value, '');
  assert.match(stdout.value, /no database connection opened/);
});

test('[CLI MOCK] pending or unknown profile cannot reach gateway; unexpected selection flags fail closed', async () => {
  let gatewayCalls = 0;
  const pendingStdout = captureStream();
  const pendingStderr = captureStream();
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const pendingCode = await runMigrationCli(profileArgs(
    '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
  ), {
    env: validEnv(),
    migrationsDir: MIGRATIONS_DIR,
    loadPlan: async () => plan,
    loadProfiles: async () => pendingProfileRegistry(plan),
    stdout: pendingStdout,
    stderr: pendingStderr,
    gatewayFactory() { gatewayCalls += 1; throw new Error('must not create gateway'); },
  });
  assert.equal(pendingCode, 4);
  assert.equal(gatewayCalls, 0);
  assert.match(pendingStderr.value, /MIGRATION_PROFILE_NOT_APPROVED/);

  const unknownCode = await runMigrationCli([
    '--profile', 'unknown-profile', '--database', 'learnloop_test',
  ], {
    migrationsDir: MIGRATIONS_DIR,
    stdout: captureStream(),
    stderr: pendingStderr,
    gatewayFactory() { gatewayCalls += 1; throw new Error('must not create gateway'); },
  });
  assert.equal(unknownCode, 3);
  assert.equal(gatewayCalls, 0);

  const bypassCode = await runMigrationCli(profileArgs('--database', 'learnloop_test', '--all'), {
    migrationsDir: MIGRATIONS_DIR,
    stdout: captureStream(),
    stderr: pendingStderr,
    gatewayFactory() { gatewayCalls += 1; throw new Error('must not create gateway'); },
  });
  assert.equal(bypassCode, 2);
  assert.equal(gatewayCalls, 0);
});

test('[PURE UNIT] profile checksum, manifest drift, dependency closure and order fail closed', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const pendingRegistry = structuredClone(await loadMigrationProfileRegistry(MIGRATIONS_DIR));
  assert.throws(
    () => resolveMigrationProfile(pendingRegistry, 'missing-profile', plan),
    (error) => error.code === 'MIGRATION_PROFILE_UNKNOWN',
  );

  const profileChecksumMismatch = structuredClone(pendingRegistry);
  profileChecksumMismatch.profiles[0].migrationIds.reverse();
  assert.throws(
    () => resolveMigrationProfile(profileChecksumMismatch, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_CHECKSUM_MISMATCH',
  );

  const rationaleDrift = structuredClone(pendingRegistry);
  rationaleDrift.profiles[0].scopeRationale += ' modified after profile hashing';
  assert.throws(
    () => resolveMigrationProfile(rationaleDrift, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_CHECKSUM_MISMATCH',
  );

  const sourceManifestDriftPlan = { ...plan, manifestSha256: '0'.repeat(64) };
  assert.throws(
    () => resolveMigrationProfile(pendingRegistry, G5_PROFILE_ID, sourceManifestDriftPlan),
    (error) => error.code === 'MIGRATION_PROFILE_MANIFEST_DRIFT',
  );

  const unsupportedProfileSchema = structuredClone(pendingRegistry);
  unsupportedProfileSchema.profiles[0].schemaVersion = 2;
  unsupportedProfileSchema.profiles[0].profileSha256 = computeMigrationProfileSha256(unsupportedProfileSchema.profiles[0]);
  assert.throws(
    () => resolveMigrationProfile(unsupportedProfileSchema, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_INVALID',
  );

  const manifestDrift = structuredClone(pendingRegistry);
  const driftProfile = manifestDrift.profiles[0];
  driftProfile.migrationChecksums['001_identity_org_core'] = '0'.repeat(64);
  driftProfile.profileSha256 = computeMigrationProfileSha256(driftProfile);
  assert.throws(
    () => resolveMigrationProfile(manifestDrift, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_MANIFEST_DRIFT',
  );

  const dependencyMissing = structuredClone(pendingRegistry);
  const dependencyProfile = dependencyMissing.profiles[0];
  dependencyProfile.migrationIds = dependencyProfile.migrationIds.filter((id) => id !== '001_identity_org_core');
  delete dependencyProfile.migrationChecksums['001_identity_org_core'];
  dependencyProfile.profileSha256 = computeMigrationProfileSha256(dependencyProfile);
  assert.throws(
    () => resolveMigrationProfile(dependencyMissing, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_DEPENDENCY_MISSING',
  );

  const orderMismatch = structuredClone(pendingRegistry);
  const orderedProfile = orderMismatch.profiles[0];
  [orderedProfile.migrationIds[1], orderedProfile.migrationIds[2]] = [orderedProfile.migrationIds[2], orderedProfile.migrationIds[1]];
  orderedProfile.profileSha256 = computeMigrationProfileSha256(orderedProfile);
  assert.throws(
    () => resolveMigrationProfile(orderMismatch, G5_PROFILE_ID, plan),
    (error) => error.code === 'MIGRATION_PROFILE_ORDER_INVALID',
  );
});

test('[CLI MOCK] actual database and account identity are verified before the migration runner is entered', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const profiles = await approvedProfileRegistry(plan);
  const selectedProfile = resolveMigrationProfile(profiles, G5_PROFILE_ID, plan);
  const requirements = collectMigrationPrivilegeRequirements(selectedProfile.plan.migrations, 'learnloop_test');
  const stdout = captureStream();
  const stderr = captureStream();
  let runnerEntered = false;
  let closed = false;
  let gatewayConfig;
  const code = await runMigrationCli(profileArgs(
    '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
  ), {
    env: validEnv(),
    migrationsDir: MIGRATIONS_DIR,
    loadProfiles: async () => profiles,
    stdout,
    stderr,
    gatewayFactory({ config }) {
      gatewayConfig = config;
      return {
        async withConnection(callback) {
          return callback({
            async query(sql) {
              if (sql.startsWith('SELECT DATABASE()')) return [[{ databaseName: 'learnloop_test', currentUser: 'learnloop_migrator@localhost' }], []];
              if (sql === 'SHOW GRANTS') return [grantsFor(requirements), []];
              throw new Error('unexpected query');
            },
          });
        },
        async close() { closed = true; },
      };
    },
    async migrationRunner(options) {
      assert.equal(options.profileId, G5_PROFILE_ID);
      runnerEntered = true;
      await options.dbGateway.withConnection(async () => {});
      return { appliedVersions: [], alreadyAppliedVersions: selectedProfile.plan.migrations.map((migration) => migration.version), blockedFiles: plan.blockedFiles };
    },
  });
  assert.equal(code, 0);
  assert.equal(runnerEntered, true);
  assert.equal(gatewayConfig.MYSQL_USER, 'learnloop_migrator');
  assert.equal(closed, true);
  assert.equal(stderr.value, '');
  assert.match(stdout.value, /Already applied and checksum-verified/);
});

test('[CLI MOCK] wrong connected identity and missing grants fail before runner or DDL', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const profiles = await approvedProfileRegistry(plan);
  const selectedProfile = resolveMigrationProfile(profiles, G5_PROFILE_ID, plan);
  const requirements = collectMigrationPrivilegeRequirements(selectedProfile.plan.migrations, 'learnloop_test');
  const env = validEnv();

  for (const scenario of [
    { name: 'wrong database', identity: { databaseName: 'learnloop_dev', currentUser: 'learnloop_migrator@localhost' }, grants: [] },
    { name: 'wrong account', identity: { databaseName: 'learnloop_test', currentUser: 'learnloop_app@localhost' }, grants: [] },
    { name: 'missing ledger permissions', identity: { databaseName: 'learnloop_test', currentUser: 'learnloop_migrator@localhost' }, grants: [
      'GRANT USAGE ON *.* TO `learnloop_migrator`@`localhost`',
      'GRANT CREATE, REFERENCES ON `learnloop_test`.* TO `learnloop_migrator`@`localhost`',
    ] },
    { name: 'excessive drop privilege', identity: { databaseName: 'learnloop_test', currentUser: 'learnloop_migrator@localhost' }, grants: [
      ...grantsFor(requirements).map((row) => Object.values(row)[0]),
      'GRANT DROP ON `learnloop_test`.* TO `learnloop_migrator`@`localhost`',
    ] },
  ]) {
    const stdout = captureStream();
    const stderr = captureStream();
    let runnerEntered = false;
    const code = await runMigrationCli(profileArgs(
      '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
    ), {
      env,
      migrationsDir: MIGRATIONS_DIR,
      loadProfiles: async () => profiles,
      stdout,
      stderr,
      gatewayFactory() {
        return {
          async withConnection(callback) {
            return callback({
              async query(sql) {
                if (sql.startsWith('SELECT DATABASE()')) return [[scenario.identity], []];
                if (sql === 'SHOW GRANTS') return [scenario.grants.map((grant) => ({ Grants: grant })), []];
                throw new Error('unexpected query');
              },
            });
          },
          async close() {},
        };
      },
      async migrationRunner(options) {
        await options.dbGateway.withConnection(async () => {});
        runnerEntered = true;
        return {};
      },
    });
    assert.equal(code, 5, scenario.name);
    assert.equal(runnerEntered, false, scenario.name);
    assert.match(stderr.value, /MIGRATION_(?:DATABASE|ACCOUNT)_IDENTITY_MISMATCH|MIGRATION_GRANTS_(?:INSUFFICIENT|EXCESSIVE)/);
  }
});

test('[CLI MOCK] TLS construction failure is sanitized and never enters migration execution', async () => {
  const plan = await loadMigrationPlan(MIGRATIONS_DIR);
  const profiles = await approvedProfileRegistry(plan);
  const stdout = captureStream();
  const stderr = captureStream();
  let runnerEntered = false;
  const code = await runMigrationCli(profileArgs(
    '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
  ), {
    env: validEnv(),
    migrationsDir: MIGRATIONS_DIR,
    loadProfiles: async () => profiles,
    stdout,
    stderr,
    gatewayFactory() { throw new Error('secret TLS path/private-key data must not print'); },
    async migrationRunner() { runnerEntered = true; return {}; },
  });
  assert.equal(code, 5);
  assert.equal(runnerEntered, false);
  assert.doesNotMatch(stderr.value, /private-key|secret TLS path/);
  assert.match(stderr.value, /MIGRATION_PREFLIGHT_FAILED/);
});

test('[CLI MOCK] blocked or drifted plan fails before gateway; apply failures expose no raw SQL or driver error', async () => {
  const realPlan = await loadMigrationPlan(MIGRATIONS_DIR);
  const profiles = await approvedProfileRegistry(realPlan);
  const selectedProfile = resolveMigrationProfile(profiles, G5_PROFILE_ID, realPlan);
  const completeRequirements = collectMigrationPrivilegeRequirements(selectedProfile.plan.migrations, 'learnloop_test');
  const stdout = captureStream();
  const stderr = captureStream();
  let gatewayCalls = 0;
  const blockedCode = await runMigrationCli(profileArgs('--database', 'learnloop_test'), {
    migrationsDir: MIGRATIONS_DIR,
    stdout,
    stderr,
    async loadPlan() { const error = new Error('blocked'); error.code = 'BLOCKED_MIGRATION_DEPENDENCY'; throw error; },
    gatewayFactory() { gatewayCalls += 1; },
  });
  assert.equal(blockedCode, 3);
  assert.equal(gatewayCalls, 0);

  const driftStdout = captureStream();
  const driftStderr = captureStream();
  const driftCode = await runMigrationCli(profileArgs('--database', 'learnloop_test'), {
    migrationsDir: MIGRATIONS_DIR,
    stdout: driftStdout,
    stderr: driftStderr,
    async loadPlan() { const error = new Error('private checksum mismatch detail'); error.code = 'MIGRATION_CHECKSUM_MISMATCH'; throw error; },
    gatewayFactory() { gatewayCalls += 1; throw new Error('must not open'); },
  });
  assert.equal(driftCode, 3);
  assert.equal(gatewayCalls, 0);
  assert.match(driftStderr.value, /MIGRATION_CHECKSUM_MISMATCH/);
  assert.doesNotMatch(driftStderr.value, /private checksum mismatch detail/);

  const failureOutput = captureStream();
  const failedCode = await runMigrationCli(profileArgs(
    '--database', 'learnloop_test', '--apply', '--confirm-database', 'learnloop_test',
  ), {
    env: validEnv(),
    migrationsDir: MIGRATIONS_DIR,
    loadProfiles: async () => profiles,
    stdout: captureStream(),
    stderr: failureOutput,
    gatewayFactory() {
      return { async withConnection(callback) {
        return callback({ async query(sql) {
          if (sql.startsWith('SELECT DATABASE()')) return [[{ databaseName: 'learnloop_test', currentUser: 'learnloop_migrator@localhost' }], []];
          if (sql === 'SHOW GRANTS') return [grantsFor(completeRequirements), []];
          throw new Error('unexpected query');
        } });
      }, async close() {} };
    },
    async migrationRunner(options) {
      await options.dbGateway.withConnection(async () => {});
      const error = new Error('raw SQL: INSERT password=secret; driver details');
      error.code = 'MIGRATION_STATEMENT_FAILED';
      error.migrationVersion = '010_selected_v1_progress_and_proposals';
      error.statementIndex = 2;
      error.cause = {
        code: 'ER_PARSE_ERROR',
        errno: 1064,
        sqlState: '42000',
        sqlMessage: 'near secret_token_value',
      };
      throw error;
    },
  });
  assert.equal(failedCode, 5);
  assert.match(failureOutput.value, /MySQL may have committed earlier statements/);
  assert.match(failureOutput.value, /Migration: 010_selected_v1_progress_and_proposals, statement 2/);
  assert.match(failureOutput.value, /Driver: code=ER_PARSE_ERROR, errno=1064, sqlState=42000\./);
  assert.doesNotMatch(failureOutput.value, /INSERT password|driver details|secret|secret_token_value/);
});

test('[PURE UNIT] migration env rejects whitespace/case migrator alias in MYSQL_USER and missing/placeholder TLS vars', () => {
  for (const badAppUser of ['learnloop_migrator', ' learnloop_migrator ', 'LEARNLOOP_MIGRATOR']) {
    assert.throws(
      () => validateMigrationEnvironment(validEnv({ MYSQL_USER: badAppUser }), 'learnloop_test'),
      (error) => error.code === 'MIGRATION_ACCOUNT_FORBIDDEN',
    );
  }
  for (const badCa of ['', '   ', 'REPLACE_WITH_LOCAL_MYSQL_CA_PEM_PATH']) {
    assert.throws(
      () => validateMigrationEnvironment(validEnv({ MYSQL_SSL_CA: badCa }), 'learnloop_test'),
      (error) => error.code === 'MIGRATION_ENV_INVALID',
    );
  }
  for (const badHost of ['', '127.0.0.1', 'REPLACE_WITH_DNS_NAME_IN_SERVER_CERT_SAN']) {
    assert.throws(
      () => validateMigrationEnvironment(validEnv({ MYSQL_TLS_SERVER_NAME: badHost }), 'learnloop_test'),
      (error) => error.code === 'MIGRATION_ENV_INVALID',
    );
  }
});

test('[PURE UNIT] port 3308 is accepted only for the declared isolated UAT instance on learnloop_dev', () => {
  const dev = { NODE_ENV: 'development', APP_ENV: 'development', MYSQL_DATABASE: 'learnloop_dev', MYSQL_PORT: '3308' };
  const refused = (error) => error.code === 'MIGRATION_ENDPOINT_NOT_ALLOWED';
  assert.equal(validateMigrationEnvironment(validEnv({ ...dev, LEARNLOOP_UAT: '1' }), 'learnloop_dev').MYSQL_PORT, 3308);
  assert.throws(() => validateMigrationEnvironment(validEnv(dev), 'learnloop_dev'), refused);
  assert.throws(() => validateMigrationEnvironment(validEnv({ ...dev, MYSQL_PORT: '3307', LEARNLOOP_UAT: '1' }), 'learnloop_dev'), refused);
  assert.throws(() => validateMigrationEnvironment(validEnv({ MYSQL_PORT: '3308', LEARNLOOP_UAT: '1' }), 'learnloop_test'), refused);
});

test('[PURE UNIT] another port needs the pinned identity of a locally created server and never reaches UAT', () => {
  const dev = { NODE_ENV: 'development', APP_ENV: 'development', MYSQL_DATABASE: 'learnloop_dev' };
  const uuid = '0f7a9c1e-1111-2222-3333-444455556666';
  const env = (extra) => validEnv({ ...dev, ...extra });
  assert.throws(() => validateMigrationEnvironment(env({ MYSQL_PORT: '3306' }), 'learnloop_dev'), { code: 'MIGRATION_ENDPOINT_NOT_ALLOWED' });
  assert.throws(() => validateMigrationEnvironment(env({ MYSQL_PORT: '3306', LEARNLOOP_LOCAL_SERVER_UUID: 'yes' }), 'learnloop_dev'), { code: 'MIGRATION_ENDPOINT_NOT_ALLOWED' });
  assert.throws(() => validateMigrationEnvironment(env({ MYSQL_PORT: '3308', LEARNLOOP_LOCAL_SERVER_UUID: uuid }), 'learnloop_dev'), { code: 'MIGRATION_ENDPOINT_NOT_ALLOWED' });
  const pinned = validateMigrationEnvironment(env({ MYSQL_PORT: '3316', LEARNLOOP_LOCAL_SERVER_UUID: uuid }), 'learnloop_dev');
  assert.equal(pinned.expectedServerUuid, uuid);
});
