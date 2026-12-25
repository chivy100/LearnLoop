import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertSafeDbTarget } from '../../../db/seeds/env-guard.js';
import {
  computeMigrationProfileSha256,
  computeMigrationChecksum,
  loadMigrationPlan,
  runMigrations,
  splitSqlStatements,
  validateMigrationSqlSafety,
} from '../../src/db/migrator.js';
import { cleanupTrackedFixtures, resolveSelfReferencingDeleteOrder } from '../helpers/fixture-cleanup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../../db/migrations');

async function writeManifestFixture(t, entries, { omitFiles = [], overrides = {}, profileStatus = 'PO_APPROVED' } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-migration-manifest-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const manifestEntries = entries.map((entry) => ({ ...entry }));
  for (const entry of manifestEntries) {
    if (!entry.file) continue;
    const content = overrides[entry.file] ?? (entry.kind === 'migration'
      ? `CREATE TABLE ${entry.id.replaceAll(/[^a-z0-9_]/gi, '_')} (id INT PRIMARY KEY);\n`
      : 'STATUS: BLOCKED\n\nExecution boundary:\n');
    if (entry.kind === 'migration' && entry.sha256 === 'AUTO') entry.sha256 = computeMigrationChecksum(content);
    if (!omitFiles.includes(entry.file)) await fs.writeFile(path.join(directory, entry.file), content, 'utf8');
  }
  const manifestText = JSON.stringify({ schemaVersion: 1, entries: manifestEntries }, null, 2);
  await fs.writeFile(path.join(directory, 'manifest.json'), manifestText, 'utf8');
  const activeEntries = manifestEntries.filter((entry) => entry.kind === 'migration' && entry.status === 'ACTIVE');
  const profile = {
    schemaVersion: 1,
    id: 'test-profile',
    version: 1,
    sourceManifest: 'manifest.json',
    sourceManifestSha256: createHash('sha256').update(manifestText, 'utf8').digest('hex'),
    status: profileStatus,
    migrationIds: activeEntries.map((entry) => entry.id),
    migrationChecksums: Object.fromEntries(activeEntries.map((entry) => [entry.id, entry.sha256])),
  };
  profile.profileSha256 = computeMigrationProfileSha256(profile);
  profile.approval = profileStatus === 'PO_APPROVED' ? {
    authority: 'PO',
    decisionRef: 'SYNTHETIC-UNIT-TEST-ONLY',
    approvedAt: '2026-01-01T00:00:00.000Z',
    profileSha256: profile.profileSha256,
  } : null;
  await fs.writeFile(path.join(directory, 'profiles.json'), JSON.stringify({ schemaVersion: 1, profiles: [profile] }, null, 2), 'utf8');
  return directory;
}

function sqlEntry(id, { status = 'ACTIVE', dependsOn = [], sha256 = 'AUTO' } = {}) {
  return { id, kind: 'migration', file: `${id}.sql`, status, sha256, dependsOn };
}

function markerEntry(id, { status = 'NOT_SELECTED_FOR_V1', dependsOn = [] } = {}) {
  return { id, kind: 'marker', file: `${id}.BLOCKED.txt`, status, sha256: null, dependsOn };
}

test('[PURE UNIT] repository manifest selects only the reconciled V1 SQL sequence and preserves conditional markers', async () => {
  const { migrations, blockedFiles, entries } = await loadMigrationPlan(MIGRATIONS_DIR);
  const expectedMigrationIds = [
    '000_schema_migrations',
    '001_identity_org_core',
    '002_market_sources_taxonomy',
    '004_personal_growth_core',
    '005_edu_hierarchy_and_community_core',
    '006_learning_support_core',
    '008_community_content_moderation',
    '009_po_db_01_forward_compliance',
    '010_selected_v1_progress_and_proposals',
  ];
  assert.deepEqual(migrations.map((migration) => migration.version), expectedMigrationIds);
  assert.equal((await loadMigrationPlan(MIGRATIONS_DIR)).allMigrations.length, 9);
  assert.deepEqual(blockedFiles, [
    '003_conditional_reference_catalogs.BLOCKED.txt',
    '004b_conditional_catalog_attempts_progress.BLOCKED.txt',
    '007_edu_snapshots_and_proposals.BLOCKED.txt',
  ]);
  assert.equal(entries.filter((entry) => entry.kind === 'migration').length, 9);
  assert.equal(entries.filter((entry) => entry.kind === 'marker').length, 3);
  assert.equal(entries.filter((entry) => entry.status === 'DEFERRED').length, 2);
  assert.equal(entries.find((entry) => entry.id.startsWith('003_')).status, 'NOT_SELECTED_FOR_V1');
  assert.equal(entries.find((entry) => entry.id.startsWith('004b_')).status, 'SELECTED_DESIGN_NOT_EXECUTABLE');
  assert.equal(entries.find((entry) => entry.id.startsWith('007_')).status, 'SELECTED_DESIGN_NOT_EXECUTABLE');
  assert.equal(entries.find((entry) => entry.id === '004_personal_growth_core').dependsOn.includes('003_conditional_reference_catalogs'), false);
  assert.equal(entries.find((entry) => entry.id === '009_po_db_01_forward_compliance').dependsOn[0], '008_community_content_moderation');
  assert.equal(entries.find((entry) => entry.id === '010_selected_v1_progress_and_proposals').dependsOn[0], '009_po_db_01_forward_compliance');
  for (const markerId of ['003_conditional_reference_catalogs', '004b_conditional_catalog_attempts_progress', '007_edu_snapshots_and_proposals']) {
    assert.equal(migrations.some((migration) => migration.dependsOn.includes(markerId)), false);
  }
  for (const entry of entries.filter((item) => item.kind === 'migration')) assert.match(entry.sha256, /^[a-f0-9]{64}$/);
});

test('[STATIC DDL] migration covers exactly the 30 inventoried gaps and selected conditional schema stays in V1 scope', async () => {
  const poDb01Sql = await fs.readFile(path.join(MIGRATIONS_DIR, '009_po_db_01_forward_compliance.sql'), 'utf8');
  const alteredTables = [...poDb01Sql.matchAll(/^ALTER TABLE\s+([a-z0-9_]+)/gim)].map((match) => match[1]);
  const expectedAlteredTables = [
    'schema_migrations', 'learning_pulses', 'watchlist_items', 'feedback_submissions', 'credentials',
    'user_security_tokens', 'learner_profiles', 'content_reactions', 'feedback_restricted_linkages',
    'auth_sessions', 'cohort_memberships', 'skill_aliases', 'instructor_assignments', 'platform_role_grants',
    'taxonomy_proposals', 'case_status_history', 'moderation_actions', 'account_status_history', 'case_responses',
    'group_memberships', 'skill_evidence_reviews', 'import_rows', 'membership_scoped_shares', 'audit_logs',
    'job_posting_skills', 'market_reports', 'ai_invocation_logs', 'consent_records', 'market_report_sources',
    'user_contextual_dismissals',
  ];
  assert.deepEqual([...alteredTables].sort(), [...expectedAlteredTables].sort());
  assert.equal(new Set(alteredTables).size, expectedAlteredTables.length);

  const selectedSql = await fs.readFile(path.join(MIGRATIONS_DIR, '010_selected_v1_progress_and_proposals.sql'), 'utf8');
  const createdTables = [...selectedSql.matchAll(/^CREATE TABLE\s+([a-z0-9_]+)/gim)].map((match) => match[1]);
  assert.deepEqual(createdTables, [
    'skill_check_attempts',
    'user_onboarding_progress',
    'user_onboarding_step_progress',
    'aggregate_snapshots',
    'improvement_proposals',
    'proposal_updates',
    'you_said_we_did_items',
  ]);
  assert.doesNotMatch(selectedSql, /^CREATE TABLE\s+(?:skill_checks|skill_check_questions|onboarding_programs|onboarding_steps)\b/gim);
  assert.doesNotMatch(selectedSql, /\b(?:skill_check_id|onboarding_program_id|onboarding_step_id|ledger_query_fingerprint)\b/i);
  assert.match(selectedSql, /program_version\s+VARCHAR\(32\)/i);
  assert.match(selectedSql, /uq_uosp_prog_version_step\s*\(user_onboarding_progress_id,\s*program_version,\s*step_key\)/i);
});

test('[PURE UNIT] validateMigrationSqlSafety blocks DROP, TRUNCATE, and SET FOREIGN_KEY_CHECKS=0', () => {
  assert.throws(() => validateMigrationSqlSafety('SET FOREIGN_KEY_CHECKS = 0;', 'bad.sql'), (e) => e.code === 'FORBIDDEN_FK_CHECK_DISABLE');
  assert.throws(() => validateMigrationSqlSafety('DROP TABLE users;', 'bad.sql'), (e) => e.code === 'FORBIDDEN_DROP_DDL');
  assert.throws(() => validateMigrationSqlSafety('TRUNCATE TABLE users;', 'bad.sql'), (e) => e.code === 'FORBIDDEN_TRUNCATE_DDL');
  assert.equal(computeMigrationChecksum('SELECT 1;\r\n'), computeMigrationChecksum('SELECT 1;\n'));
});

test('[PURE UNIT] splitSqlStatements handles strings, escapes, backticks, comments, and rejects unsupported SQL fail-closed', async (t) => {
  const sql = [
    '-- leading; comment with DROP TABLE;',
    '# hash; comment',
    'CREATE TABLE `semi;col` (',
    "  `val` VARCHAR(64) DEFAULT 'a;b''c\\'d;e',",
    '  `tag` VARCHAR(32) DEFAULT "x;y\\"z"',
    ') /* inline; block; comment */ ENGINE=InnoDB; -- trailing; comment',
    '',
    '/* multi-line',
    '   comment; ignore;',
    '*/',
    "INSERT INTO `semi;col` (`val`) VALUES ('ok;done');",
  ].join('\n');

  const stmts = splitSqlStatements(sql);
  assert.equal(stmts.length, 2);
  assert.match(stmts[0], /^CREATE TABLE `semi;col`/);
  assert.match(stmts[0], /DEFAULT 'a;b''c\\'d;e'/);
  assert.equal(stmts[1], "INSERT INTO `semi;col` (`val`) VALUES ('ok;done')");

  // Unterminated string/comment/identifier and unsupported syntax must fail closed
  assert.throws(() => splitSqlStatements("SELECT 'unterminated;"), (e) => e.code === 'SQL_SYNTAX_ERROR');
  assert.throws(() => splitSqlStatements('SELECT `unterminated;'), (e) => e.code === 'SQL_SYNTAX_ERROR');
  assert.throws(() => splitSqlStatements('/* unterminated comment; SELECT 1;'), (e) => e.code === 'SQL_SYNTAX_ERROR');
  assert.throws(() => splitSqlStatements('/*!40000 SELECT 1 */;'), (e) => e.code === 'UNSUPPORTED_MIGRATION_SQL_SYNTAX');
  assert.throws(() => splitSqlStatements('DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; END //'), (e) => e.code === 'UNSUPPORTED_MIGRATION_SQL_SYNTAX');

  // Comments containing DROP/TRUNCATE do not trigger false positive, while real statements still fail
  assert.doesNotThrow(() => validateMigrationSqlSafety('-- comment mentioning DROP TABLE users;\nSELECT 1;', 'ok.sql'));

  const duplicateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-mig-dup-'));
  t.after(() => fs.rm(duplicateDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(duplicateDir, '000_schema_migrations.sql'), 'CREATE TABLE schema_migrations (id INT PRIMARY KEY);');
  await fs.writeFile(path.join(duplicateDir, '001_first.sql'), 'CREATE TABLE a (id INT PRIMARY KEY);');
  await fs.writeFile(path.join(duplicateDir, '001_second.sql'), 'CREATE TABLE b (id INT PRIMARY KEY);');
  await fs.writeFile(path.join(duplicateDir, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    entries: [
      { id: '000_schema_migrations', kind: 'migration', file: '000_schema_migrations.sql', status: 'ACTIVE', sha256: computeMigrationChecksum('CREATE TABLE schema_migrations (id INT PRIMARY KEY);'), dependsOn: [] },
      { id: '001_first', kind: 'migration', file: '001_first.sql', status: 'ACTIVE', sha256: computeMigrationChecksum('CREATE TABLE a (id INT PRIMARY KEY);'), dependsOn: ['000_schema_migrations'] },
      { id: '001_second', kind: 'migration', file: '001_second.sql', status: 'ACTIVE', sha256: computeMigrationChecksum('CREATE TABLE b (id INT PRIMARY KEY);'), dependsOn: ['000_schema_migrations'] },
    ],
  }));
  await assert.rejects(() => loadMigrationPlan(duplicateDir), (e) => e.code === 'DUPLICATE_MIGRATION_VERSION');
});

test('[PURE UNIT] assertSafeDbTarget enforces learnloop_test/learnloop_dev boundaries, case-normalization, and allowlist', () => {
  assert.throws(
    () => assertSafeDbTarget({ appEnv: 'development', nodeEnv: 'development', databaseName: 'demo_express', operation: 'migrate' }),
    (e) => e.code === 'FORBIDDEN_DATABASE_TARGET',
  );
  for (const prodVariant of ['production', 'PRODUCTION', ' Production ', 'staging']) {
    assert.throws(
      () => assertSafeDbTarget({ appEnv: prodVariant, nodeEnv: 'development', databaseName: 'learnloop_dev', operation: 'dev_seed' }),
      (e) => e.code === 'PROD_SEED_OR_CLEANUP_FORBIDDEN',
    );
    assert.throws(
      () => assertSafeDbTarget({ appEnv: 'development', nodeEnv: prodVariant === 'staging' ? 'PRODUCTION' : prodVariant, databaseName: 'learnloop_dev', operation: 'demo_seed' }),
      (e) => e.code === 'PROD_SEED_OR_CLEANUP_FORBIDDEN',
    );
  }
  for (const invalidEnv of [undefined, null, '', 'prod', 'qa', 123]) {
    assert.throws(
      () => assertSafeDbTarget({ appEnv: invalidEnv, nodeEnv: 'development', databaseName: 'learnloop_dev', operation: 'dev_seed' }),
      (e) => e.code === 'INVALID_ENV_CLASSIFICATION',
    );
  }
  assert.throws(
    () => assertSafeDbTarget({ appEnv: 'test', nodeEnv: 'test', databaseName: 'learnloop_dev', operation: 'test_fixture_cleanup' }),
    (e) => e.code === 'TEST_SCHEMA_MISMATCH',
  );
  assert.throws(
    () => assertSafeDbTarget({ appEnv: 'development', nodeEnv: 'development', databaseName: 'learnloop_test', operation: 'test_fixture_cleanup' }),
    (e) => e.code === 'TEST_ENV_MISMATCH',
  );

  const ok = assertSafeDbTarget({ appEnv: ' TEST ', nodeEnv: 'test', databaseName: 'learnloop_test', operation: 'test_fixture_cleanup' });
  assert.equal(ok.databaseName, 'learnloop_test');
  assert.equal(ok.appEnv, 'test');
});

test('[PURE UNIT] migration manifest rejects missing checksum/file/dependency, cycles, non-active dependencies, and checksum drift', async (t) => {
  const base = [sqlEntry('000_schema_migrations')];
  const cases = [
    { name: 'missing checksum', entries: [{ ...sqlEntry('000_schema_migrations'), sha256: null }], omitFiles: [], expected: 'MIGRATION_CHECKSUM_MISSING' },
    { name: 'missing dependency declaration', entries: [{ ...sqlEntry('000_schema_migrations'), dependsOn: undefined }], expected: 'MIGRATION_MANIFEST_INVALID' },
    { name: 'missing file', entries: base, omitFiles: ['000_schema_migrations.sql'], expected: 'MIGRATION_FILE_MISSING' },
    { name: 'missing marker file', entries: [...base, markerEntry('001_unselected')], omitFiles: ['001_unselected.BLOCKED.txt'], expected: 'MIGRATION_FILE_MISSING' },
    { name: 'duplicate manifest entry', entries: [...base, sqlEntry('000_schema_migrations')], expected: 'MIGRATION_MANIFEST_INVALID' },
    { name: 'missing dependency', entries: [{ ...sqlEntry('000_schema_migrations'), dependsOn: ['999_missing'] }], expected: 'MIGRATION_DEPENDENCY_MISSING' },
    { name: 'dependency cycle', entries: [sqlEntry('000_schema_migrations', { dependsOn: ['001_next'] }), sqlEntry('001_next', { dependsOn: ['000_schema_migrations'] })], expected: 'MIGRATION_DEPENDENCY_CYCLE' },
    { name: 'active depends on not selected', entries: [sqlEntry('000_schema_migrations'), markerEntry('001_unselected'), sqlEntry('002_next', { dependsOn: ['000_schema_migrations', '001_unselected'] })], expected: 'BLOCKED_MIGRATION_DEPENDENCY' },
    { name: 'active depends on design required', entries: [sqlEntry('000_schema_migrations'), sqlEntry('001_design_required', { status: 'DESIGN_REQUIRED', dependsOn: ['000_schema_migrations'] }), sqlEntry('002_next', { dependsOn: ['000_schema_migrations', '001_design_required'] })], expected: 'BLOCKED_MIGRATION_DEPENDENCY' },
    { name: 'active depends on deferred', entries: [sqlEntry('000_schema_migrations'), sqlEntry('001_deferred', { status: 'DEFERRED', dependsOn: ['000_schema_migrations'] }), sqlEntry('002_next', { dependsOn: ['000_schema_migrations', '001_deferred'] })], expected: 'BLOCKED_MIGRATION_DEPENDENCY' },
    { name: 'checksum drift', entries: [sqlEntry('000_schema_migrations', { sha256: '0'.repeat(64) })], expected: 'MIGRATION_CHECKSUM_MISMATCH' },
    { name: 'malformed marker content', entries: [sqlEntry('000_schema_migrations'), markerEntry('001_malformed')], overrides: { '001_malformed.BLOCKED.txt': 'not a migration marker\n' }, expected: 'MIGRATION_MARKER_INVALID' },
  ];
  for (const item of cases) {
    const directory = await writeManifestFixture(t, item.entries, { omitFiles: item.omitFiles, overrides: item.overrides });
    await assert.rejects(() => loadMigrationPlan(directory), (error) => error.code === item.expected, item.name);
  }
});

test('[PURE UNIT] every SQL file is inventoried; bad names and unlisted files fail closed', async (t) => {
  const malformedNameDir = await writeManifestFixture(t, [sqlEntry('000_schema_migrations')]);
  await fs.writeFile(path.join(malformedNameDir, 'extra.sql'), 'CREATE TABLE ignored (id INT PRIMARY KEY);\n');
  await assert.rejects(() => loadMigrationPlan(malformedNameDir), (error) => error.code === 'MIGRATION_FILE_NAME_INVALID');

  const unlistedDir = await writeManifestFixture(t, [sqlEntry('000_schema_migrations')]);
  await fs.writeFile(path.join(unlistedDir, '001_unlisted.sql'), 'CREATE TABLE unlisted (id INT PRIMARY KEY);\n');
  await assert.rejects(() => loadMigrationPlan(unlistedDir), (error) => error.code === 'MIGRATION_MANIFEST_MISMATCH');

  const caseVariantDir = await writeManifestFixture(t, [sqlEntry('000_schema_migrations')]);
  await fs.writeFile(path.join(caseVariantDir, '001_UpperCase.sql'), 'CREATE TABLE uppercase_name (id INT PRIMARY KEY);\n');
  await assert.rejects(() => loadMigrationPlan(caseVariantDir), (error) => error.code === 'MIGRATION_FILE_NAME_INVALID');
});

test('[PURE UNIT] nested SQL migration files are rejected before the plan can be used', async (t) => {
  const directory = await writeManifestFixture(t, [sqlEntry('000_schema_migrations')]);
  const nestedDirectory = path.join(directory, 'nested', 'batch');
  await fs.mkdir(nestedDirectory, { recursive: true });
  await fs.writeFile(path.join(nestedDirectory, '001_hidden.sql'), 'CREATE TABLE hidden (id INT PRIMARY KEY);\n');

  await assert.rejects(
    () => loadMigrationPlan(directory),
    (error) => error.code === 'MIGRATION_NESTED_SQL_FORBIDDEN' && error.message.includes('nested'),
  );
});

test('[PURE UNIT] manifest file paths cannot escape the migration directory', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-migration-path-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    entries: [{
      id: '000_schema_migrations', kind: 'migration', file: '../outside.sql', status: 'ACTIVE',
      sha256: '0'.repeat(64), dependsOn: [],
    }],
  }));
  await assert.rejects(() => loadMigrationPlan(directory), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');
});

test('[PURE UNIT] symlinked migration files cannot resolve outside the migration directory', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-migration-symlink-'));
  const externalPath = path.join(os.tmpdir(), `ll-outside-migration-${process.pid}-${Date.now()}.sql`);
  t.after(async () => {
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(externalPath, { force: true });
  });
  const sql = 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n';
  await fs.writeFile(externalPath, sql);
  try {
    await fs.symlink(externalPath, path.join(directory, '000_schema_migrations.sql'), 'file');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip(`Windows host does not permit test symlink creation (${error.code})`);
      return;
    }
    throw error;
  }
  await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    entries: [{
      id: '000_schema_migrations', kind: 'migration', file: '000_schema_migrations.sql', status: 'ACTIVE',
      sha256: computeMigrationChecksum(sql), dependsOn: [],
    }],
  }));
  await assert.rejects(() => loadMigrationPlan(directory), (error) => error.code === 'MIGRATION_FILE_TYPE_INVALID');
});

test('[PURE UNIT] malformed manifest JSON fails closed', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-migration-json-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, 'manifest.json'), '{"schemaVersion":');
  await assert.rejects(() => loadMigrationPlan(directory), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');
});

test('[IN-MEMORY MOCK] only an explicitly active, dependency-satisfied plan executes in declared order', async (t) => {
  const migrationsDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations'),
    sqlEntry('001_selected', { dependsOn: ['000_schema_migrations'] }),
    markerEntry('003_not_selected'),
  ], { overrides: { '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n' } });
  // Stateful in-memory DDL simulator (cannot substitute for real MySQL 8.0.44 verification, only proves migrator flow)
  const createdTables = new Set();
  const recordedMigrations = [];
  const executedSql = [];
  let connectionCalls = 0;
  const statefulGateway = {
    async withConnection(cb) {
      connectionCalls += 1;
      return cb({
        async execute(sql, params) {
          executedSql.push(sql);
          if (/^CREATE TABLE schema_migrations\b/i.test(sql) && createdTables.has('schema_migrations')) {
            const dup = new Error("Table 'schema_migrations' already exists");
            dup.errno = 1050;
            throw dup;
          }
          const createMatch = /^CREATE TABLE(?:\s+IF NOT EXISTS)?\s+([a-z0-9_]+)/i.exec(sql);
          if (createMatch) {
            createdTables.add(createMatch[1].toLowerCase());
          }
          if (/^INSERT INTO schema_migrations\b/i.test(sql)) {
            recordedMigrations.push({
              version: params[0],
              checksum_sha256: params[1],
              status: params[4],
            });
          }
          return [[], []];
        },
        async query(sql) {
          if (/GET_LOCK\(/i.test(sql)) return [[{ acquired: 1 }], []];
          if (/RELEASE_LOCK\(/i.test(sql)) return [[{ released: 1 }], []];
          return [[...recordedMigrations], []];
        },
      });
    },
  };

  // Run 1: Fresh synthetic plan executes only its explicitly ACTIVE migration entries.
  const firstRun = await runMigrations({
    migrationsDir,
    profileId: 'test-profile',
    dbGateway: statefulGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
  });
  assert.deepEqual(firstRun.appliedVersions, ['000_schema_migrations', '001_selected']);
  assert.equal(firstRun.appliedVersions[0], '000_schema_migrations');
  assert.equal(createdTables.size, 2);
  assert.equal(recordedMigrations.length, 2);
  assert.equal(
    executedSql.filter((s) => /^CREATE TABLE(?:\s+IF NOT EXISTS)?\s+schema_migrations\b/i.test(s)).length,
    1,
  );
  assert.deepEqual(firstRun.blockedFiles, ['003_not_selected.BLOCKED.txt']);

  // Run 2: Re-run after bootstrap must skip all active migrations cleanly.
  const secondRun = await runMigrations({
    migrationsDir,
    profileId: 'test-profile',
    dbGateway: statefulGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
  });
  assert.deepEqual(secondRun.appliedVersions, []);
  assert.equal(recordedMigrations.length, 2);

  // Non-'applied' status in schema_migrations must fail closed
  const plan = await loadMigrationPlan(migrationsDir);
  const invalidStatusGateway = {
    async withConnection(cb) {
      return cb({
        execute: async () => [[], []],
        query: async (sql) => /GET_LOCK\(/i.test(sql)
          ? [[{ acquired: 1 }], []]
          : (/RELEASE_LOCK\(/i.test(sql)
            ? [[{ released: 1 }], []]
            : [[{ version: plan.migrations[0].version, checksum_sha256: plan.migrations[0].checksumSha256, status: 'failed' }], []]),
      });
    },
  };
  await assert.rejects(
    () =>
      runMigrations({
        migrationsDir,
        profileId: 'test-profile',
        dbGateway: invalidStatusGateway,
        appEnv: 'test',
        nodeEnv: 'test',
        databaseName: 'learnloop_test',
      }),
    (e) => e.code === 'MIGRATION_INVALID_PRIOR_STATUS',
  );

  // Checksum mismatch fails closed
  const tamperedGateway = {
    async withConnection(cb) {
      return cb({
        execute: async () => [[], []],
        query: async (sql) => /GET_LOCK\(/i.test(sql)
          ? [[{ acquired: 1 }], []]
          : (/RELEASE_LOCK\(/i.test(sql)
            ? [[{ released: 1 }], []]
            : [[{ version: '000_schema_migrations', checksum_sha256: '0'.repeat(64), status: 'applied' }], []]),
      });
    },
  };
  await assert.rejects(
    () =>
      runMigrations({
        migrationsDir,
        profileId: 'test-profile',
        dbGateway: tamperedGateway,
        appEnv: 'test',
        nodeEnv: 'test',
        databaseName: 'learnloop_test',
      }),
    (e) => e.code === 'MIGRATION_CHECKSUM_MISMATCH' && plan.migrations.length === 2,
  );
  assert.equal(connectionCalls, 2);
});

test('[IN-MEMORY MOCK] migration advisory lock serializes runners per database and fails closed before DDL', async (t) => {
  const migrationsDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations'),
    sqlEntry('001_selected', { dependsOn: ['000_schema_migrations'] }),
  ], { overrides: { '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n' } });
  let lockHeld = false;
  let unblockFirstMigration;
  let firstMigrationStarted;
  const firstMigrationStartedPromise = new Promise((resolve) => { firstMigrationStarted = resolve; });
  const firstMigrationGate = new Promise((resolve) => { unblockFirstMigration = resolve; });
  const executedSql = [];
  const recordedMigrations = [];
  let releaseCount = 0;
  const dbGateway = {
    async withConnection(callback) {
      return callback({
        async query(sql, params) {
          if (/GET_LOCK\(/i.test(sql)) {
            assert.equal(params[0].length <= 64, true);
            if (lockHeld) return [[{ acquired: 0 }], []];
            lockHeld = true;
            return [[{ acquired: 1 }], []];
          }
          if (/RELEASE_LOCK\(/i.test(sql)) {
            releaseCount += 1;
            lockHeld = false;
            return [[{ released: 1 }], []];
          }
          return [[...recordedMigrations], []];
        },
        async execute(sql, params) {
          executedSql.push(sql);
          if (/^CREATE TABLE 001_selected\b/i.test(sql)) {
            firstMigrationStarted();
            await firstMigrationGate;
          }
          if (/^INSERT INTO schema_migrations\b/i.test(sql)) {
            recordedMigrations.push({ version: params[0], checksum_sha256: params[1], status: params[4] });
          }
          return [[], []];
        },
      });
    },
  };
  const options = {
    migrationsDir,
    profileId: 'test-profile',
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
  };
  const firstRun = runMigrations(options);
  await firstMigrationStartedPromise;
  await assert.rejects(() => runMigrations(options), (error) => error.code === 'MIGRATION_LOCK_UNAVAILABLE');
  assert.equal(executedSql.filter((sql) => /^CREATE TABLE 001_selected\b/i.test(sql)).length, 1);
  unblockFirstMigration();
  const completed = await firstRun;
  assert.deepEqual(completed.appliedVersions, ['000_schema_migrations', '001_selected']);
  assert.equal(releaseCount, 1);
  assert.equal(lockHeld, false);
});

test('[IN-MEMORY MOCK] inconsistent ledger dependency history fails before any pending migration DDL', async (t) => {
  const migrationsDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations'),
    sqlEntry('001_selected', { dependsOn: ['000_schema_migrations'] }),
    sqlEntry('002_selected', { dependsOn: ['001_selected'] }),
  ], { overrides: { '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n' } });
  const plan = await loadMigrationPlan(migrationsDir);
  const existingRows = [plan.migrations[0], plan.migrations[2]].map((migration) => ({
    version: migration.version,
    checksum_sha256: migration.checksumSha256,
    status: 'applied',
  }));
  const executedSql = [];
  const dbGateway = {
    async withConnection(callback) {
      return callback({
        async execute(sql) { executedSql.push(sql); return [[], []]; },
        async query(sql) {
          if (/GET_LOCK\(/i.test(sql)) return [[{ acquired: 1 }], []];
          if (/RELEASE_LOCK\(/i.test(sql)) return [[{ released: 1 }], []];
          return [[...existingRows], []];
        },
      });
    },
  };

  await assert.rejects(
    () => runMigrations({
      migrationsDir,
      profileId: 'test-profile',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    (error) => error.code === 'MIGRATION_HISTORY_DEPENDENCY_GAP',
  );
  assert.equal(executedSql.filter((sql) => /^CREATE TABLE 00[12]_selected\b/i.test(sql)).length, 0);
  assert.equal(executedSql.some((sql) => /^INSERT INTO schema_migrations\b/i.test(sql)), false);
});

test('[IN-MEMORY MOCK] failed DDL does not record the migration as applied and releases its advisory lock', async (t) => {
  const migrationsDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations'),
    sqlEntry('001_partial', { dependsOn: ['000_schema_migrations'] }),
  ], {
    overrides: {
      '000_schema_migrations.sql': 'CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY);\n',
      '001_partial.sql': 'CREATE TABLE first_part (id INT PRIMARY KEY);\nCREATE TABLE second_part (id INT PRIMARY KEY);\n',
    },
  });
  const recordedVersions = [];
  const executedSql = [];
  let released = 0;
  const dbGateway = {
    async withConnection(callback) {
      return callback({
        async query(sql) {
          if (/GET_LOCK\(/i.test(sql)) return [[{ acquired: 1 }], []];
          if (/RELEASE_LOCK\(/i.test(sql)) { released += 1; return [[{ released: 1 }], []]; }
          return [recordedVersions.map((row) => ({ ...row })), []];
        },
        async execute(sql, params) {
          executedSql.push(sql);
          if (/^CREATE TABLE second_part\b/i.test(sql)) throw new Error('synthetic DDL failure');
          if (/^INSERT INTO schema_migrations\b/i.test(sql)) {
            recordedVersions.push({ version: params[0], checksum_sha256: params[1], status: params[4] });
          }
          return [[], []];
        },
      });
    },
  };
  await assert.rejects(
    () => runMigrations({
      migrationsDir,
      profileId: 'test-profile',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    (error) => error.code === 'MIGRATION_STATEMENT_FAILED'
      && error.migrationVersion === '001_partial'
      && error.statementIndex === 2
      && error.cause?.message === 'synthetic DDL failure',
  );
  assert.ok(executedSql.some((sql) => /^CREATE TABLE first_part\b/i.test(sql)));
  assert.ok(executedSql.some((sql) => /^CREATE TABLE second_part\b/i.test(sql)));
  assert.deepEqual(recordedVersions.map((row) => row.version), ['000_schema_migrations']);
  assert.equal(released, 1);
});

test('[PURE UNIT] no active plan, blocked dependency, or removed partial bypass reaches the DB gateway', async (t) => {
  let calls = 0;
  const dbGateway = { async withConnection() { calls += 1; throw new Error('unexpected connection'); } };
  const noActiveDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations', { status: 'DESIGN_REQUIRED' }),
  ]);
  await assert.rejects(
    () => runMigrations({
      migrationsDir: noActiveDir,
      profileId: 'test-profile',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    (error) => error.code === 'NO_ACTIVE_MIGRATIONS',
  );
  await assert.rejects(
    () => runMigrations({ migrationsDir: MIGRATIONS_DIR, dbGateway, appEnv: 'test', nodeEnv: 'test', databaseName: 'learnloop_test', allowPartialWithBlockedDependencies: true }),
    (error) => error.code === 'MIGRATION_BYPASS_REMOVED',
  );

  const blockedDir = await writeManifestFixture(t, [
    sqlEntry('000_schema_migrations'),
    markerEntry('001_blocked'),
    sqlEntry('002_selected', { dependsOn: ['000_schema_migrations', '001_blocked'] }),
  ]);
  await assert.rejects(
    () => runMigrations({
      migrationsDir: blockedDir,
      profileId: 'test-profile',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    (error) => error.code === 'BLOCKED_MIGRATION_DEPENDENCY',
  );
  assert.equal(calls, 0);
});

test('[PURE UNIT] pending profile is rejected by the runner before the DB gateway', async (t) => {
  let calls = 0;
  const dbGateway = { async withConnection() { calls += 1; throw new Error('unexpected connection'); } };
  const migrationsDir = await writeManifestFixture(t, [sqlEntry('000_schema_migrations')], {
    profileStatus: 'PENDING_PO_APPROVAL',
  });
  await assert.rejects(
    () => runMigrations({
      migrationsDir,
      profileId: 'test-profile',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    (error) => error.code === 'MIGRATION_PROFILE_NOT_APPROVED',
  );
  assert.equal(calls, 0);
});

test('[PURE UNIT] approved real G5 v2 profile reaches only the injected guarded gateway', async () => {
  let calls = 0;
  const dbGateway = { async withConnection() { calls += 1; throw new Error('synthetic gateway boundary'); } };
  await assert.rejects(
    () => runMigrations({
      migrationsDir: MIGRATIONS_DIR,
      profileId: 'g5-foundation',
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
    }),
    /synthetic gateway boundary/,
  );
  assert.equal(calls, 1);
});

test('[IN-MEMORY MOCK] cleanupTrackedFixtures deletes post_comments (depth DESC) and auth_sessions (topological replaced_by_session_id order) fail-closed', async () => {
  const queries = [];
  // Out-of-order IDs: T0(900) -> T1(100) -> T2(500) where naive ORDER BY id ASC would delete T1 before T0
  const sessionGraphRows = [
    { id: 100, replaced_by_session_id: 500 },
    { id: 500, replaced_by_session_id: null },
    { id: 900, replaced_by_session_id: 100 },
  ];

  const mockGateway = {
    async withTransaction(cb) {
      return cb({
        async execute(sql, params) {
          queries.push({ sql, params });
          if (/^SELECT\s+id,\s+replaced_by_session_id\s+FROM\s+auth_sessions\b/i.test(sql)) {
            return [sessionGraphRows, []];
          }
          return [{ affectedRows: /^DELETE\s+FROM\s+auth_sessions\s+WHERE\s+id\s*=\s*\?/i.test(sql) ? 1 : params.length }];
        },
      });
    },
  };

  await cleanupTrackedFixtures({
    dbGateway: mockGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    trackedIdsByTable: {
      users: [10],
      auth_sessions: [100, 500, 900],
      post_comments: [301, 302],
      moderation_actions: [401],
    },
    expectedAffectedByTable: {
      moderation_actions: 1,
      post_comments: 2,
      auth_sessions: 3,
      users: 1,
    },
  });

  // Note: Runtime MySQL CHECK & FK enforcement remains NOT VERIFIED until DB Provisioning.
  assert.deepEqual(
    queries.map((q) => ({ sql: q.sql, params: q.params })),
    [
      { sql: 'DELETE FROM moderation_actions WHERE id IN (?)', params: [401] },
      { sql: 'DELETE FROM post_comments WHERE id IN (?, ?) ORDER BY depth DESC, id DESC', params: [301, 302] },
      { sql: 'SELECT id, replaced_by_session_id FROM auth_sessions WHERE id IN (?, ?, ?) OR replaced_by_session_id IN (?, ?, ?)', params: [100, 500, 900, 100, 500, 900] },
      { sql: 'DELETE FROM auth_sessions WHERE id = ?', params: [900] },
      { sql: 'DELETE FROM auth_sessions WHERE id = ?', params: [100] },
      { sql: 'DELETE FROM auth_sessions WHERE id = ?', params: [500] },
      { sql: 'DELETE FROM users WHERE id IN (?)', params: [10] },
    ],
  );
  assert.equal(queries.some((q) => /^UPDATE\s+(auth_sessions|post_comments)\b/i.test(q.sql)), false);

  // Stateful mock simulating post_comments(depth=2 parent->depth=1) + auth_sessions multi-chain non-monotonic IDs
  const simulatedCommentRows = [
    { id: 302, depth: 2, parent_comment_id: 301 },
    { id: 301, depth: 1, parent_comment_id: null },
  ];
  const commentOrderDeleted = [];
  const postCommentCheckGateway = {
    async withTransaction(cb) {
      return cb({
        async execute(sql, params) {
          if (/^DELETE FROM post_comments\b/i.test(sql)) {
            assert.match(sql, /ORDER BY depth DESC, id DESC$/);
            const sorted = simulatedCommentRows
              .filter((r) => params.includes(r.id))
              .sort((a, b) => (b.depth - a.depth) || (b.id - a.id));
            commentOrderDeleted.push(...sorted.map((r) => r.id));
            return [{ affectedRows: sorted.length }];
          }
          return [{ affectedRows: params.length }];
        },
      });
    },
  };
  await cleanupTrackedFixtures({
    dbGateway: postCommentCheckGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    trackedIdsByTable: { post_comments: [301, 302] },
    expectedAffectedByTable: { post_comments: 2 },
  });
  assert.deepEqual(commentOrderDeleted, [302, 301]);

  // Affected rows mismatch must throw fail-closed so outer TX rolls back
  await assert.rejects(
    () =>
      cleanupTrackedFixtures({
        dbGateway: mockGateway,
        appEnv: 'test',
        nodeEnv: 'test',
        databaseName: 'learnloop_test',
        trackedIdsByTable: { users: [10] },
        expectedAffectedByTable: { users: 2 },
      }),
    (e) => e.code === 'CLEANUP_AFFECTED_ROWS_MISMATCH',
  );
});

test('[PURE UNIT] resolveSelfReferencingDeleteOrder handles arbitrary IDs, long/multi chains, and fails closed on cycles or external refs', async () => {
  // Long 5-generation chain with non-monotonic IDs: T0(5000) -> T1(200) -> T2(4000) -> T3(100) -> T4(3000)
  const longChainOrder = resolveSelfReferencingDeleteOrder({
    trackedIds: [100, 200, 3000, 4000, 5000],
    rows: [
      { id: 100, replaced_by_session_id: 3000 },
      { id: 200, replaced_by_session_id: 4000 },
      { id: 3000, replaced_by_session_id: null },
      { id: 4000, replaced_by_session_id: 100 },
      { id: 5000, replaced_by_session_id: 200 },
    ],
  });
  assert.deepEqual(longChainOrder, [5000, 200, 4000, 100, 3000]);

  // Multiple independent chains: A(900->100->500) and B(800->300->700)
  const multiChainOrder = resolveSelfReferencingDeleteOrder({
    trackedIds: [100, 300, 500, 700, 800, 900],
    rows: [
      { id: 900, replaced_by_session_id: 100 },
      { id: 100, replaced_by_session_id: 500 },
      { id: 500, replaced_by_session_id: null },
      { id: 800, replaced_by_session_id: 300 },
      { id: 300, replaced_by_session_id: 700 },
      { id: 700, replaced_by_session_id: null },
    ],
  });
  assert.ok(multiChainOrder.indexOf(900) < multiChainOrder.indexOf(100));
  assert.ok(multiChainOrder.indexOf(100) < multiChainOrder.indexOf(500));
  assert.ok(multiChainOrder.indexOf(800) < multiChainOrder.indexOf(300));
  assert.ok(multiChainOrder.indexOf(300) < multiChainOrder.indexOf(700));

  // Cycle detection (10 -> 20 -> 10) and self-cycle (10 -> 10)
  assert.throws(
    () =>
      resolveSelfReferencingDeleteOrder({
        trackedIds: [10, 20],
        rows: [
          { id: 10, replaced_by_session_id: 20 },
          { id: 20, replaced_by_session_id: 10 },
        ],
      }),
    (e) => e.code === 'FIXTURE_DEPENDENCY_CYCLE',
  );
  assert.throws(
    () =>
      resolveSelfReferencingDeleteOrder({
        trackedIds: [10],
        rows: [{ id: 10, replaced_by_session_id: 10 }],
      }),
    (e) => e.code === 'FIXTURE_DEPENDENCY_CYCLE',
  );

  // Outbound & inbound external references outside trackedIds MUST fail closed before any DELETE
  assert.throws(
    () =>
      resolveSelfReferencingDeleteOrder({
        trackedIds: [10, 20],
        rows: [
          { id: 10, replaced_by_session_id: 9999 },
          { id: 20, replaced_by_session_id: null },
        ],
      }),
    (e) => e.code === 'EXTERNAL_FIXTURE_REFERENCE',
  );
  assert.throws(
    () =>
      resolveSelfReferencingDeleteOrder({
        trackedIds: [10],
        rows: [
          { id: 10, replaced_by_session_id: null },
          { id: 8888, replaced_by_session_id: 10 },
        ],
      }),
    (e) => e.code === 'EXTERNAL_FIXTURE_REFERENCE',
  );

  // Verify cleanupTrackedFixtures executes 0 DELETE statements when cycle/external ref detected
  const cycleDeletes = [];
  const abortingGateway = {
    async withTransaction(cb) {
      return cb({
        async execute(sql) {
          if (/^SELECT\b/i.test(sql)) {
            return [[{ id: 10, replaced_by_session_id: 20 }, { id: 20, replaced_by_session_id: 10 }], []];
          }
          cycleDeletes.push(sql);
          return [{ affectedRows: 1 }];
        },
      });
    },
  };
  await assert.rejects(
    () =>
      cleanupTrackedFixtures({
        dbGateway: abortingGateway,
        appEnv: 'test',
        nodeEnv: 'test',
        databaseName: 'learnloop_test',
        trackedIdsByTable: { auth_sessions: [10, 20] },
      }),
    (e) => e.code === 'FIXTURE_DEPENDENCY_CYCLE',
  );
  assert.equal(cycleDeletes.length, 0);
});

test('[STATIC DDL REGRESSION] MySQL 8.0 reserved keyword row_number is backtick-quoted in import_rows and unquoted nowhere else', async () => {
  const sql002 = await fs.readFile(path.join(MIGRATIONS_DIR, '002_market_sources_taxonomy.sql'), 'utf8');
  assert.match(sql002, /^\s*`row_number`\s+INT UNSIGNED NOT NULL,/m);
  assert.match(sql002, /UNIQUE KEY uq_ir_batch_row \(import_batch_id,\s*`row_number`\)/);

  const files = (await fs.readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql'));
  for (const file of files) {
    const text = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const codeOnly = lines[i].replace(/--.*$/, '');
      const unquoted = codeOnly.match(/(?<!`)row_number(?!`)/i);
      assert.equal(unquoted, null, `Found unquoted reserved identifier row_number in ${file}:${i + 1}`);
    }
  }
});

test('[IN-MEMORY MOCK] a database that applied an earlier text of a migration is accepted only for a listed checksum', async (t) => {
  const earlier = 'a'.repeat(64);
  const migrationsDir = await writeManifestFixture(t, [{ ...sqlEntry('000_schema_migrations'), previousSha256: [earlier] }]);
  const gateway = (checksum) => ({
    async withConnection(cb) {
      return cb({
        execute: async () => [[], []],
        query: async (sql) => {
          if (/GET_LOCK\(/i.test(sql)) return [[{ acquired: 1 }], []];
          if (/RELEASE_LOCK\(/i.test(sql)) return [[{ released: 1 }], []];
          return [[{ version: '000_schema_migrations', checksum_sha256: checksum, status: 'applied' }], []];
        },
      });
    },
  });
  const run = (checksum) => runMigrations({
    migrationsDir, profileId: 'test-profile', dbGateway: gateway(checksum), appEnv: 'test', nodeEnv: 'test', databaseName: 'learnloop_test',
  });
  assert.deepEqual((await run(earlier)).appliedVersions, []);
  await assert.rejects(() => run('b'.repeat(64)), (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH');
});
