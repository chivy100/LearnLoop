import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computeMigrationProfileSha256,
  getMigrationProfileManifestFile,
  getMigrationManifestHashes,
  loadMigrationPlan,
  loadMigrationProfileRegistry,
  resolveMigrationProfile,
  runMigrations,
} from '../../src/db/migrator.js';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations');
const G5_MANIFEST_SHA256 = '0f83a2ebc9f6093a607314c8ffd95d607a3d079ded92b938e9b401a9eb40594c';
const G5_PROFILE_SHA256 = '39bd766c19af5eb51f69ab8ced2eedfa7de950fcc99f0efc720919d8ee4d9862';
const G6_MIGRATION_IDS = [
  '010_selected_v1_progress_and_proposals',
  '011_import_batch_payload_fingerprint',
  '012_market_source_governance',
  '013_learning_pulse_optional_fields',
  '014_community_post_type',
  '015_support_exceptional_approvals',
  '016_support_identity_boundary', '017_support_sender_unlinkability', '018_email_outbox', '019_org_share_grants', '020_role_governance', '021_two_approvals_and_reviews', '022_analytics_query_ledger', '023_standard_record_columns', '024_job_postings_url_unique', '025_user_notifications', '026_account_closure_requests', '027_group_ownership_and_content_edits', '028_taxonomy_change_proposals', '029_support_followup_and_identity_requests', '030_verified_level_and_archive',
];
const G5_MIGRATION_IDS = [
  '000_schema_migrations',
  '001_identity_org_core',
  '002_market_sources_taxonomy',
  '004_personal_growth_core',
  '005_edu_hierarchy_and_community_core',
  '006_learning_support_core',
  '008_community_content_moderation',
  '009_po_db_01_forward_compliance',
];

async function copyMigrations(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-versioned-migrations-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.cp(MIGRATIONS_DIR, directory, { recursive: true });
  return directory;
}

async function createApprovedG6Fixture(t) {
  const directory = await copyMigrations(t);
  const profilePath = path.join(directory, 'profiles.json');
  const registry = JSON.parse(await fs.readFile(profilePath, 'utf8'));
  const g6 = registry.profiles.find((profile) => profile.id === 'g6-domain');
  g6.status = 'PO_APPROVED';
  g6.profileSha256 = computeMigrationProfileSha256(g6);
  g6.approval = {
    authority: 'PO',
    decisionRef: 'SYNTHETIC-TEST-ONLY',
    approvedAt: '2026-12-21T00:00:00.000Z',
    profileSha256: g6.profileSha256,
  };
  await fs.writeFile(profilePath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.g6-domain.json'), 'utf8'));
  const entries = new Map(manifest.entries.map((entry) => [entry.id, entry]));
  const baselineRows = G5_MIGRATION_IDS.map((version) => ({
    version,
    checksum_sha256: entries.get(version).sha256,
    status: 'applied',
  }));
  return { directory, baselineRows };
}

function createLedgerGateway({ rows, queryError, ledgerResult } = {}) {
  const executedSql = [];
  const calls = { ledger: 0, release: 0, lock: 0 };
  const dbGateway = {
    async withConnection(callback) {
      return callback({
        async query(sql) {
          if (sql.includes('GET_LOCK')) { calls.lock += 1; return [[{ acquired: 1 }], []]; }
          if (sql.includes('RELEASE_LOCK')) { calls.release += 1; return [[{ released: 1 }], []]; }
          if (sql.includes('schema_migrations')) {
            calls.ledger += 1;
            if (queryError) throw queryError;
            return ledgerResult === undefined ? [rows ?? [], []] : ledgerResult;
          }
          throw new Error(`Unexpected test query: ${sql}`);
        },
        async execute(sql) { executedSql.push(sql); return [[], []]; },
      });
    },
  };
  return { dbGateway, executedSql, calls };
}

function runApprovedG6(directory, dbGateway) {
  return runMigrations({
    migrationsDir: directory,
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    profileId: 'g6-domain',
  });
}

test('[PURE UNIT] G5 keeps its exact legacy manifest and approval fingerprint while G6@16 selects only 010–030 and records its approval', async () => {
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const g5Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.json' });
  const g6Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.g6-domain.json' });
  const g5 = resolveMigrationProfile(registry, 'g5-foundation', g5Plan);
  const g6 = resolveMigrationProfile(registry, 'g6-domain', g6Plan, {
    manifestPlans: { 'manifest.json': g5Plan, 'manifest.g6-domain.json': g6Plan },
  });

  assert.equal(g5Plan.manifestSha256, G5_MANIFEST_SHA256);
  assert.equal(g5.profileSha256, G5_PROFILE_SHA256);
  assert.equal(g5.approved, true);
  assert.deepEqual(g5.plan.migrations.map((migration) => migration.version), [
    '000_schema_migrations', '001_identity_org_core', '002_market_sources_taxonomy',
    '004_personal_growth_core', '005_edu_hierarchy_and_community_core',
    '006_learning_support_core', '008_community_content_moderation', '009_po_db_01_forward_compliance',
  ]);
  assert.equal(g6Plan.manifestFile, 'manifest.g6-domain.json');
  assert.equal(g6Plan.allMigrations.length, 29);
  assert.deepEqual(g6.plan.migrations.map((migration) => migration.version), G6_MIGRATION_IDS);
  assert.deepEqual(g6.fullMigrationIds, [...g5.profile.migrationIds, ...G6_MIGRATION_IDS]);
  assert.equal(g6.profile.version, 16);
  assert.equal(g6.approved, true);
  assert.equal(g6.profile.status, 'PO_APPROVED');
  assert.equal(g6.profile.approval?.decisionRef, 'Approved g6-domain@16 by the project owner (verified skill level and archived skills).');
  assert.equal(g6.profile.approval?.profileSha256, g6.profileSha256);
  assert.equal(g6.profile.sourceManifest, 'manifest.g6-domain.json');
  assert.equal(g6.profile.baseProfile.profileSha256, G5_PROFILE_SHA256);
});

test('[PURE UNIT] manifest selection is allowlisted and never falls back when G6 manifest is absent', async (t) => {
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const invalidRegistry = structuredClone(registry);
  invalidRegistry.profiles.find((profile) => profile.id === 'g6-domain').sourceManifest = '../manifest.json';
  assert.throws(() => getMigrationProfileManifestFile(invalidRegistry, 'g6-domain'), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');
  await assert.rejects(() => loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: '..\\manifest.json' }), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');
  await assert.rejects(() => loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: path.resolve(MIGRATIONS_DIR, 'manifest.json') }), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');

  const directory = await copyMigrations(t);
  await fs.rm(path.join(directory, 'manifest.g6-domain.json'));
  await assert.rejects(() => loadMigrationPlan(directory, { manifestFile: 'manifest.g6-domain.json' }), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');
});

test('[PURE UNIT] G6 source hash, checksum, duplicate IDs/paths, and missing files fail closed', async (t) => {
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const g5Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.json' });
  const g6Plan = await loadMigrationPlan(MIGRATIONS_DIR, { manifestFile: 'manifest.g6-domain.json' });
  const drifted = structuredClone(registry);
  const g6 = drifted.profiles.find((profile) => profile.id === 'g6-domain');
  g6.sourceManifestSha256 = '0'.repeat(64);
  g6.profileSha256 = computeMigrationProfileSha256(g6);
  assert.throws(() => resolveMigrationProfile(drifted, 'g6-domain', g6Plan, {
    manifestPlans: { 'manifest.json': g5Plan, 'manifest.g6-domain.json': g6Plan },
  }), (error) => error.code === 'MIGRATION_PROFILE_MANIFEST_DRIFT');

  const directory = await copyMigrations(t);
  const manifestPath = path.join(directory, 'manifest.g6-domain.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.entries.push(structuredClone(manifest.entries.find((entry) => entry.id === G6_MIGRATION_IDS[0])));
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await assert.rejects(() => loadMigrationPlan(directory, { manifestFile: 'manifest.g6-domain.json' }), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');

  const duplicatePathDirectory = await copyMigrations(t);
  const duplicatePathManifestPath = path.join(duplicatePathDirectory, 'manifest.g6-domain.json');
  const duplicatePathManifest = JSON.parse(await fs.readFile(duplicatePathManifestPath, 'utf8'));
  const duplicatePathEntry = structuredClone(duplicatePathManifest.entries.find((entry) => entry.id === G6_MIGRATION_IDS[0]));
  duplicatePathEntry.id = 'synthetic_duplicate_path';
  duplicatePathManifest.entries.push(duplicatePathEntry);
  await fs.writeFile(duplicatePathManifestPath, `${JSON.stringify(duplicatePathManifest, null, 2)}\n`, 'utf8');
  await assert.rejects(() => loadMigrationPlan(duplicatePathDirectory, { manifestFile: 'manifest.g6-domain.json' }), (error) => error.code === 'MIGRATION_MANIFEST_INVALID');

  const tamperedDirectory = await copyMigrations(t);
  await fs.appendFile(path.join(tamperedDirectory, '011_import_batch_payload_fingerprint.sql'), '\n-- integrity test mutation\n', 'utf8');
  await assert.rejects(() => loadMigrationPlan(tamperedDirectory, { manifestFile: 'manifest.g6-domain.json' }), (error) => error.code === 'MIGRATION_CHECKSUM_MISMATCH');

  const missingDirectory = await copyMigrations(t);
  await fs.rm(path.join(missingDirectory, '014_community_post_type.sql'));
  await assert.rejects(() => loadMigrationPlan(missingDirectory, { manifestFile: 'manifest.g6-domain.json' }), (error) => error.code === 'MIGRATION_FILE_MISSING');

  const invalidInventoryDirectory = await copyMigrations(t);
  await fs.writeFile(path.join(invalidInventoryDirectory, 'manifest.json'), '{invalid json', 'utf8');
  await assert.rejects(() => loadMigrationPlan(invalidInventoryDirectory, {
    manifestFile: 'manifest.g6-domain.json',
    expectedManifestSha256ByFile: getMigrationManifestHashes(registry),
  }), (error) => error.code === 'MIGRATION_MANIFEST_HASH_MISMATCH');
});

test('[IN-MEMORY MOCK] G6 runner requires the complete G5 ledger before any incremental DDL', async (t) => {
  const { directory } = await createApprovedG6Fixture(t);
  const { dbGateway, executedSql, calls } = createLedgerGateway({ rows: [] });
  await assert.rejects(() => runMigrations({
    migrationsDir: directory,
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    profileId: 'g6-domain',
  }), (error) => error.code === 'MIGRATION_PROFILE_BASE_NOT_APPLIED');
  assert.equal(executedSql.length, 0);
  assert.equal(calls.release, 1);
});

test('[IN-MEMORY MOCK] G6 rejects duplicate ledger versions before DDL and releases lock', async (t) => {
  const { directory, baselineRows } = await createApprovedG6Fixture(t);
  for (const duplicate of [
    { ...baselineRows[0] },
    { ...baselineRows[0], checksum_sha256: '0'.repeat(64) },
    { ...baselineRows[0], status: 'failed' },
  ]) {
    const { dbGateway, executedSql, calls } = createLedgerGateway({ rows: [...baselineRows, duplicate] });
    await assert.rejects(() => runApprovedG6(directory, dbGateway), (error) => error.code === 'MIGRATION_LEDGER_DUPLICATE_VERSION');
    assert.equal(executedSql.length, 0);
    assert.equal(calls.release, 1);
  }
});

test('[IN-MEMORY MOCK] G6 rejects wrong baseline checksum and invalid status before DDL and releases lock', async (t) => {
  const { directory, baselineRows } = await createApprovedG6Fixture(t);
  for (const [index, replacement, expectedCode] of [
    [2, { checksum_sha256: '0'.repeat(64) }, 'MIGRATION_CHECKSUM_MISMATCH'],
    [4, { status: 'failed' }, 'MIGRATION_INVALID_PRIOR_STATUS'],
  ]) {
    const rows = baselineRows.map((row, rowIndex) => rowIndex === index ? { ...row, ...replacement } : row);
    const { dbGateway, executedSql, calls } = createLedgerGateway({ rows });
    await assert.rejects(() => runApprovedG6(directory, dbGateway), (error) => error.code === expectedCode);
    assert.equal(executedSql.length, 0);
    assert.equal(calls.release, 1);
  }
});

test('[IN-MEMORY MOCK] G6 propagates ledger query failures and releases lock without DDL', async (t) => {
  const { directory } = await createApprovedG6Fixture(t);
  const queryError = new Error('synthetic ledger query failure');
  const { dbGateway, executedSql, calls } = createLedgerGateway({ queryError });
  await assert.rejects(() => runApprovedG6(directory, dbGateway), (error) => error === queryError);
  assert.equal(executedSql.length, 0);
  assert.equal(calls.release, 1);
});

test('[IN-MEMORY MOCK] complete valid G5 baseline executes only G6 migrations 010–030 in order', async (t) => {
  const { directory, baselineRows } = await createApprovedG6Fixture(t);
  assert.deepEqual(baselineRows.map((row) => row.version), G5_MIGRATION_IDS);
  const { dbGateway, executedSql, calls } = createLedgerGateway({ rows: baselineRows });
  const result = await runApprovedG6(directory, dbGateway);
  const plan = await loadMigrationPlan(directory, { manifestFile: 'manifest.g6-domain.json' });
  const migrationsById = new Map(plan.allMigrations.map((migration) => [migration.version, migration]));
  const expectedDdl = G6_MIGRATION_IDS.flatMap((migrationId) => migrationsById.get(migrationId).statements);
  assert.deepEqual(result.appliedVersions, G6_MIGRATION_IDS);
  assert.deepEqual(executedSql.filter((sql) => !/^INSERT INTO schema_migrations\b/i.test(sql)), expectedDdl);
  assert.equal(executedSql.filter((sql) => /^INSERT INTO schema_migrations\b/i.test(sql)).length, G6_MIGRATION_IDS.length);
  assert.equal(calls.ledger, 1);
  assert.equal(calls.release, 1);
});

test('[IN-MEMORY MOCK] unusable G6 ledger results fail closed before DDL and release lock', async (t) => {
  const { directory, baselineRows } = await createApprovedG6Fixture(t);
  const invalidResults = [
    null,
    [],
    [null, []],
    [[null, ...baselineRows], []],
    [[{ ...baselineRows[0], version: undefined }, ...baselineRows.slice(1)], []],
    [[{ ...baselineRows[0], checksum_sha256: undefined }, ...baselineRows.slice(1)], []],
  ];
  for (const ledgerResult of invalidResults) {
    const { dbGateway, executedSql, calls } = createLedgerGateway({ ledgerResult });
    await assert.rejects(() => runApprovedG6(directory, dbGateway), (error) => error.code === 'MIGRATION_LEDGER_INVALID');
    assert.equal(executedSql.length, 0);
    assert.equal(calls.release, 1);
  }
});

test('[IN-MEMORY MOCK] unapproved G6 profile is rejected before database gateway or ledger access', async (t) => {
  const directory = await copyMigrations(t);
  const profilePath = path.join(directory, 'profiles.json');
  const registry = JSON.parse(await fs.readFile(profilePath, 'utf8'));
  const g6 = registry.profiles.find((profile) => profile.id === 'g6-domain');
  g6.status = 'PENDING_PO_APPROVAL';
  g6.approval = null;
  await fs.writeFile(profilePath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  let gatewayCalls = 0;
  const dbGateway = { async withConnection() { gatewayCalls += 1; throw new Error('gateway must not be reached'); } };
  await assert.rejects(() => runMigrations({
    migrationsDir: directory,
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    profileId: 'g6-domain',
  }), (error) => error.code === 'MIGRATION_PROFILE_NOT_APPROVED');
  assert.equal(gatewayCalls, 0);
});

test('[WINDOWS FILESYSTEM] external directory junction is rejected before reading migration content', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-migration-junction-'));
  const externalDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'll-outside-junction-'));
  t.after(async () => {
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(externalDirectory, { recursive: true, force: true });
  });
  const externalSql = path.join(externalDirectory, 'outside.sql');
  const sentinel = 'CREATE TABLE outside_sentinel (id INT PRIMARY KEY);\n';
  await fs.writeFile(externalSql, sentinel);
  const junction = path.join(directory, '000_schema_migrations.sql');
  try {
    await fs.symlink(externalDirectory, junction, 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip(`Windows host does not permit directory junction creation (${error.code})`);
      return;
    }
    throw error;
  }
  await assert.rejects(() => loadMigrationPlan(directory), (error) => error.code === 'MIGRATION_DIRECTORY_SYMLINK_FORBIDDEN');
  assert.equal(await fs.readFile(externalSql, 'utf8'), sentinel);
});

test('[PURE UNIT] G6@16 manifest and profile hashes are reproducible without changing the legacy manifest', async () => {
  const manifestBytes = await fs.readFile(path.join(MIGRATIONS_DIR, 'manifest.g6-domain.json'));
  const manifestHash = createHash('sha256').update(manifestBytes).digest('hex');
  const registry = await loadMigrationProfileRegistry(MIGRATIONS_DIR);
  const profile = registry.profiles.find((candidate) => candidate.id === 'g6-domain');
  assert.equal(profile.version, 16);
  assert.equal(profile.sourceManifestSha256, manifestHash);
  assert.equal(profile.profileSha256, computeMigrationProfileSha256(profile));
  assert.equal(profile.status, 'PO_APPROVED');
  assert.equal(profile.approval?.decisionRef, 'Approved g6-domain@16 by the project owner (verified skill level and archived skills).');
  assert.equal(profile.approval?.profileSha256, profile.profileSha256);
});
