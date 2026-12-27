/** CSV role and skill import, publisher request limits, and the new-role notice, against live MySQL. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuthRepository } from '../../src/modules/identity/auth.repository.js';
import { createMarketImportBatchRepository } from '../../src/modules/market/import-batch.repository.js';
import { createMarketImportBatchService } from '../../src/modules/market/import-batch.service.js';
import { MARKET_SYNC_FETCH_ACTION, reserveProviderFetches, withMarketSyncLock } from '../../src/modules/market/providers/sync-limits.js';
import { createPublicMarketRepository } from '../../src/modules/market/public-market.repository.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';
const options = {
  timeout: 60_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
};

function connect(t) {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));
  const db = createDbGateway({ config });
  t.after(() => db.close());
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];
  const insert = async (table, row) => {
    const columns = Object.keys(row);
    return String((await q(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row))).insertId);
  };
  const user = async (label) => {
    const publicId = randomUUID();
    const email = `${label}-${publicId}@example.invalid`;
    const id = await insert('users', { public_id: publicId, email_normalized: email, email_display: email, display_name: label, status: 'active', email_verified_at: '2026-01-01 00:00:00.000' });
    return { id, publicId };
  };
  return { db, q, insert, user };
}

test('[GATED MYSQL INTEGRATION] imported roles and skills can be searched and appear in a report', options, async (t) => {
  const { db, q, insert, user } = connect(t);
  const run = randomUUID().slice(0, 8);
  const admin = await user('csv-admin');
  await insert('platform_role_grants', { user_id: admin.id, role_code: 'platform_admin', status: 'active' });
  const sourceId = await insert('data_sources', {
    source_key: `csv-${run}`, name: `CSV ${run}`, source_kind: 'real', geography_default: 'vn_onsite_hybrid', tos_legal_basis: 'Test fixture',
    status: 'verified_active', created_by_user_id: admin.id, verified_by_user_id: admin.id, verified_at: '2026-01-01 00:00:00.000',
  });
  const roleId = await insert('canonical_roles', { code: `role-${run}`, name: `Role ${run}`, domain_track: 'ai_data', status: 'active' });
  const skillId = await insert('canonical_skills', { code: `skill-${run}`, name: `Skill ${run}`, category: 'Test', status: 'active' });
  const otherSkillId = await insert('canonical_skills', { code: `other-${run}`, name: `Other ${run}`, category: 'Test', status: 'active' });
  await insert('skill_aliases', { canonical_skill_id: skillId, alias_normalized: `alias ${run}`, alias_display: `Alias ${run}` });

  const service = createMarketImportBatchService({ repository: createMarketImportBatchRepository({ dbGateway: db }), auditWriter: createAuditWriter() });
  const headers = ['title', 'external_ref', 'role', 'skills_raw', 'collected_at'];
  const open = async (name, rows) => {
    const step = { authContext: { userId: admin.id }, idempotencyKey: `${name}-${run}-key-000001` };
    step.batchId = (await service.create({ ...step, payload: { sourceId, originalFilename: `${name}.csv` } })).batchId;
    const preview = await service.preview({
      ...step,
      csvImport: { headers, rows, rowCount: rows.length, byteLength: 200, fileSha256: name.charCodeAt(0).toString(16).repeat(32), fields: { mapping: JSON.stringify(Object.fromEntries(headers.map((h) => [h, h]))) } },
    });
    return { step, preview };
  };

  const url = (n) => `https://jobs.example.invalid/${run}/${n}`;
  const { step, preview } = await open('a', [
    [`Matched ${run}`, url(1), `role ${run}`, `ALIAS ${run}, Skill ${run}; Other ${run} | Unknown ${run}`, '2026-12-20'],
    [`Unmatched ${run}`, url(2), 'Head Gardener', '', '2026-12-21'],
  ]);
  assert.deepEqual(preview.previewRows.map((row) => row.warnings.map((warning) => warning.code)), [['SKILLS_NOT_RECOGNIZED'], ['ROLE_NOT_RECOGNIZED']]);
  for (const sourceKind of ['synthetic', undefined]) {
    await assert.rejects(service.confirm({ ...step, sourceKind }), (error) => error.statusCode === 409 && error.code === 'IMPORT_SOURCE_KIND_MISMATCH');
  }
  await q("UPDATE data_sources SET source_kind = 'synthetic' WHERE id = ?", [sourceId]);
  await assert.rejects(service.confirm({ ...step, sourceKind: 'real' }), (error) => error.code === 'IMPORT_SOURCE_KIND_MISMATCH', 'the source changed kind after the preview');
  await q("UPDATE data_sources SET source_kind = 'real' WHERE id = ?", [sourceId]);
  assert.equal((await q('SELECT COUNT(*) AS n FROM job_postings WHERE data_source_id = ?', [sourceId]))[0].n, 0, 'nothing is written to the wrong kind of source');
  assert.equal((await service.confirm({ ...step, sourceKind: 'real' })).reportCreated, true);

  const market = createPublicMarketRepository({ dbGateway: db });
  const search = async (filter) => (await market.search({ datasetType: 'real', sortBy: 'collectedAt', sortOrder: 'desc', limit: 20, ...filter })).items.map((job) => job.title);
  assert.deepEqual(await search({ roleId }), [`Matched ${run}`]);
  assert.deepEqual(await search({ skillId }), [`Matched ${run}`]);
  assert.deepEqual(await search({ skillId: otherSkillId, itDomain: 'AI_DATA' }), [`Matched ${run}`]);
  assert.equal((await search({ q: run })).length, 2, 'the row without a match is imported too');

  const reports = await q('SELECT r.sample_size AS n, r.metrics_snapshot_json AS snapshot, s.record_count_contributed AS contributed FROM market_reports r JOIN market_report_sources s ON s.market_report_id = r.id WHERE s.data_source_id = ?', [sourceId]);
  assert.equal(reports.length, 1);
  assert.deepEqual([reports[0].n, reports[0].contributed], [2, 2]);
  const snapshot = typeof reports[0].snapshot === 'string' ? JSON.parse(reports[0].snapshot) : reports[0].snapshot;
  assert.deepEqual(snapshot.topMetrics, [{ label: `Other ${run}`, count: 1, ratioPct: '50.0' }, { label: `Skill ${run}`, count: 1, ratioPct: '50.0' }]);

  const second = await open('b', [[`Retired ${run}`, url(3), '', `Skill ${run}`, '2026-12-22']]);
  await q("UPDATE canonical_skills SET status = 'deprecated' WHERE id = ?", [skillId]);
  await assert.rejects(service.confirm({ ...second.step, sourceKind: 'real' }), (error) => error.statusCode === 409 && error.code === 'IMPORT_TAXONOMY_CHANGED');
  assert.equal((await search({ q: run })).length, 2, 'nothing is written when a skill was retired after the preview');
});

test('[GATED MYSQL INTEGRATION] a publisher is asked no more than its daily limit, and one sync runs at a time', options, async (t) => {
  const { db, q } = connect(t);
  const run = randomUUID().slice(0, 8);
  const limited = { id: 'limited', dailyFetchLimit: 4, source: { sourceKey: `limited-${run}` } };
  const free = { id: 'free', source: { sourceKey: `free-${run}` } };
  const reserve = () => reserveProviderFetches({ dbGateway: db, auditWriter: createAuditWriter(), providers: [limited, free] });
  const past = (hours) => q(
    `INSERT INTO audit_logs (action_code, target_type, target_ref, outcome, created_at) VALUES (?, 'data_source', ?, 'success', UTC_TIMESTAMP(3) - INTERVAL ${hours} HOUR)`,
    [MARKET_SYNC_FETCH_ACTION, limited.source.sourceKey],
  );
  for (const hours of [30, 25, 25, 25, 23]) await past(hours);

  for (let i = 0; i < 3; i += 1) assert.deepEqual((await reserve()).allowed, [limited, free], 'requests older than 24 hours no longer count');
  const over = await reserve();
  assert.deepEqual(over.allowed, [free], 'the fifth request in 24 hours is not made; other publishers are unaffected');
  const wait = new Date(over.deferred[0].nextAllowedAt).getTime() - Date.now();
  assert.ok(wait > 50 * 60_000 && wait < 70 * 60_000, `free again when the oldest of the four is a day old, got ${wait} ms`);
  assert.equal((await q('SELECT COUNT(*) AS n FROM audit_logs WHERE target_ref = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL 24 HOUR', [limited.source.sourceKey]))[0].n, 4, 'a request that was not made is not recorded');

  let finish;
  const held = new Promise((resolve) => { finish = resolve; });
  let started;
  const running = new Promise((resolve) => { started = resolve; });
  const first = withMarketSyncLock({ dbGateway: db }, async () => { started(); await held; return 'done'; });
  await running;
  await assert.rejects(withMarketSyncLock({ dbGateway: db }, async () => 'never'), (error) => error.code === 'MARKET_SYNC_ALREADY_RUNNING');
  finish();
  assert.equal(await first, 'done');
  await assert.rejects(withMarketSyncLock({ dbGateway: db }, async () => { throw new Error('sync failed'); }), /sync failed/u);
  assert.equal(await withMarketSyncLock({ dbGateway: db }, async () => 'again'), 'again', 'a finished or failed sync frees the lock');
});

test('[GATED MYSQL INTEGRATION] a new organization role is announced until the person has seen it', options, async (t) => {
  const { db, q, insert, user } = connect(t);
  const run = randomUUID().slice(0, 8);
  const [member, admin] = [await user('member'), await user('org-admin')];
  const orgId = await insert('organizations', { public_id: randomUUID(), slug: `org-${run}`, name: `Org ${run}`, status: 'approved', created_by_user_id: admin.id });
  const membershipId = await insert('org_memberships', { user_id: member.id, organization_id: orgId, status: 'active', assigned_by_user_id: admin.id });
  const grant = (roleCode) => insert('membership_roles', { org_membership_id: membershipId, role_code: roleCode, status: 'active', assigned_by_user_id: admin.id });
  const oldRole = await grant('learner');
  await q('UPDATE membership_roles SET updated_at = UTC_TIMESTAMP(3) - INTERVAL 31 DAY WHERE id = ?', [oldRole]);
  await grant('instructor');

  const auth = createAuthRepository({ dbGateway: db, auditWriter: createAuditWriter() });
  const context = async () => (await auth.getLiveUserContextsByPublicId(member.publicId)).orgContexts[0];
  const before = await context();
  assert.deepEqual([before.roles, before.newRoles], [['learner', 'instructor'], ['instructor']], 'a role held for long is not news');

  await auth.markRolesSeen({ userId: member.id, seenUntil: new Date(before.newRolesGrantedAt) });
  assert.deepEqual((await context()).newRoles, []);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  await grant('mentor');
  assert.deepEqual((await context()).newRoles, ['mentor'], 'a later role is announced again');
  await auth.markRolesSeen({ userId: member.id, seenUntil: new Date(0) });
  assert.deepEqual((await context()).newRoles, ['mentor'], 'the mark never moves back');
  await auth.markRolesSeen({ userId: member.id, seenUntil: new Date('2999-01-01') });
  await q("UPDATE membership_roles SET updated_at = UTC_TIMESTAMP(3) + INTERVAL 1 SECOND WHERE org_membership_id = ? AND role_code = 'mentor'", [membershipId]);
  assert.deepEqual((await context()).newRoles, ['mentor'], 'a date in the future cannot hide later roles');
});
