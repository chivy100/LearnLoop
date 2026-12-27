/** Data from an external source is stored only after vetting and activation by a second Platform Admin. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { persistMarketSyncToDb } from '../../src/modules/market/providers/market-sync.service.js';
import { createMarketSourceRepository } from '../../src/modules/market/source-governance.repository.js';
import { MARKET_SOURCE_RUBRIC_CRITERIA } from '../../src/modules/market/source-governance.schemas.js';
import { createMarketSourceGovernanceService } from '../../src/modules/market/source-governance.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] a synced source stores nothing until a second admin activates it', {
  timeout: 60_000,
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test');
  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.ok(![3307, 3308].includes(config.MYSQL_PORT));
  const db = createDbGateway({ config });
  t.after(() => db.close());
  const q = async (sql, params = []) => (await db.withConnection((c) => c.execute(sql, params)))[0];
  const service = createMarketSourceGovernanceService({
    repository: createMarketSourceRepository({ dbGateway: db }),
    auditWriter: createAuditWriter(),
  });

  const admin = async (label) => {
    const publicId = randomUUID();
    const email = `sync-${label}-${publicId}@example.invalid`;
    const id = (await q("INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at) VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))", [publicId, email, email, label])).insertId;
    await q("INSERT INTO platform_role_grants (user_id, role_code, status) VALUES (?, 'platform_admin', 'active')", [id]);
    return { userId: id, tokenVersion: '1' };
  };
  const [author, second] = [await admin('author'), await admin('second')];

  const run = randomUUID().slice(0, 8);
  const [vetted, unvetted] = [`sync-vetted-${run}`, `sync-unvetted-${run}`];
  // A period of its own keeps this report apart from any other in the shared test schema.
  const day = `20${String(30 + Math.floor(Math.random() * 60))}-01-01`;
  const at = `${day}T00:00:00.000Z`;
  const provider = (sourceKey) => ({
    provider: sourceKey, category: 'job_postings', sourceKey, sourceName: sourceKey, referenceUrl: 'https://example.com/jobs',
    evidenceReferenceUrl: 'https://example.com/terms', ok: true, snapshotComplete: false, rejectedExternalIds: [],
    refreshCadence: 'daily', attributionText: 'Attribution required',
  });
  const job = (sourceKey, externalRecordId) => ({
    sourceKey, externalRecordId, title: `Role ${externalRecordId}`, companyName: 'Example', roleCode: `role-${externalRecordId}`.slice(0, 60),
    roleName: `Role ${externalRecordId}`, domainTrack: 'software_engineering', careerLevel: 'junior', geographyScope: 'vn_eligible_remote',
    locationLabel: null, salaryMin: null, salaryMax: null, currencyCode: null, descriptionSummary: 'Text',
    sourceUrl: `https://example.com/jobs/${externalRecordId}`, collectedAt: at, sourcePublishedAt: null, sourceUpdatedAt: null,
    freshnessStatus: 'unknown', dedupFingerprint: null, fingerprintVersion: null, matchText: 'nothing',
  });
  const jobRecords = [job(vetted, `a-${run}`), job(unvetted, `b-${run}`), job(unvetted, `c-${run}`)];
  const sync = () => persistMarketSyncToDb({
    dbGateway: db,
    actorUserId: author.userId,
    syncResult: {
      dataMode: 'real', startedAt: at, completedAt: at, providerResults: [provider(vetted), provider(unvetted)],
      totals: { jobRecords: 3, freshnessUnknownCount: 3 }, trackCounts: { software_engineering: 3 }, levelCounts: { junior: 3 },
      dedupSummary: {}, indicatorRecords: [], taxonomyRecords: [], jobRecords,
    },
  });
  const source = async (key) => (await q('SELECT id, status FROM data_sources WHERE source_key = ?', [key]))[0];
  const postings = async (key) => Number((await q('SELECT COUNT(*) AS n FROM job_postings j JOIN data_sources d ON d.id = j.data_source_id WHERE d.source_key = ?', [key]))[0].n);
  const reports = () => q('SELECT sample_size AS sampleSize, freshness_unknown_count AS unknownCount, metrics_snapshot_json AS snapshot FROM market_reports WHERE period_start_date = ?', [day]);

  const first = await sync();
  assert.deepEqual(first.skippedUnverifiedSources.map((s) => s.status), ['candidate', 'candidate']);
  assert.equal((await source(vetted)).status, 'candidate');
  assert.equal(await postings(vetted), 0);
  assert.equal((await reports()).length, 0, 'no report is made from sources nobody activated');
  assert.equal((await q('SELECT id FROM canonical_roles WHERE name = ?', [`Role a-${run}`])).length, 0);

  const sourceId = String((await source(vetted)).id);
  const move = (who, status) => service.transition({ authContext: who, sourceId, status, requestId: randomUUID() });
  await assert.rejects(move(second, 'verified_active'), (error) => error.code === 'SOURCE_VETTING_INCOMPLETE');
  await service.update({ authContext: author, sourceId, requestId: randomUUID(), payload: {
    name: vetted, sourceKind: 'real', publisherOwner: 'Example', referenceUrl: 'https://example.com/jobs',
    evidenceReferenceUrl: 'https://example.com/terms', geographyScope: 'vn_eligible_remote', legalBasis: 'Public API terms',
    tosAndDataRightsNotes: 'Attribution kept', rubric: MARKET_SOURCE_RUBRIC_CRITERIA.map((criterion) => ({ criterion, result: 'pass', notes: '' })),
  } });
  await assert.rejects(move(author, 'verified_active'), (error) => error.code === 'SOURCE_SECOND_ADMIN_REQUIRED');
  await move(second, 'verified_active');

  const again = await sync();
  assert.equal(again.jobsInserted, 1);
  assert.deepEqual(again.skippedUnverifiedSources, [{ sourceKey: unvetted, status: 'candidate' }]);
  assert.equal(await postings(vetted), 1);
  assert.equal(await postings(unvetted), 0);
  const [report] = await reports();
  const snapshot = typeof report.snapshot === 'string' ? JSON.parse(report.snapshot) : report.snapshot;
  assert.deepEqual([report.sampleSize, report.unknownCount, snapshot.trackCounts, snapshot.levelCounts], [1, 1, { software_engineering: 1 }, { junior: 1 }]);

  await move(second, 'hidden');
  const hidden = await sync();
  assert.equal(hidden.jobsUpdated, 0, 'a hidden source is not refreshed');
});
