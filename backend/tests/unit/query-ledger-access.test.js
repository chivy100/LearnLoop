import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createQueryLedger } from '../../src/modules/education/query-ledger.js';
import { parsePeriodBucket } from '../../src/modules/education/report-catalogue.js';

const root = new URL('../../../', import.meta.url);
const rootDir = fileURLToPath(root);

function collectRouteAndControllerFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRouteAndControllerFiles(full, out);
    else if (entry.name.endsWith('.routes.js') || entry.name.endsWith('.controller.js')) out.push(full);
  }
  return out;
}

test('the runtime account cannot read scopes or rewrite ledger entries, and no route exposes them', () => {
  const grants = readFileSync(new URL('db/provision/03_app_grants.sql', root), 'utf8');
  const granted = (table) => grants.match(new RegExp(`GRANT ([A-Z, ]+) ON learnloop_dev\\.${table} TO`, 'u'))?.[1];
  assert.equal(granted('analytics_query_releases'), 'SELECT, INSERT, DELETE');
  assert.equal(granted('analytics_query_scopes'), 'INSERT, UPDATE');
  const targets = [
    ...collectRouteAndControllerFiles(path.join(rootDir, 'backend/src/modules')),
    ...collectRouteAndControllerFiles(path.join(rootDir, 'backend/src/http')),
  ];
  assert.ok(targets.length > 0, 'Expected module/http route and controller files to exist');
  for (const file of targets) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /analytics_query_/u, path.relative(rootDir, file));
  }
});

test('query ledger blocks within-response differencing and keeps rejected candidates out of priors', async () => {
  const stored = [];
  const fakeRepo = {
    async touchQueryScope() {},
    async deleteExpiredQueryReleases() {},
    async findQueryReleasesForShare() { return structuredClone(stored); },
    async insertQueryRelease(_tx, row) { stored.push({ actorId: row.actorUserId, fingerprint: row.fingerprint, periodStart: new Date(row.periodStartMs), periodEnd: new Date(row.periodEndMs), tokens: row.memberTokens }); },
  };
  const ledger = createQueryLedger({ secret: 'test-only-ledger-secret-0123456789-abcdef', repository: fakeRepo });
  const period = parsePeriodBucket('2026-11', { now: new Date('2027-06-01') });
  const people = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `person-${from + i}`);
  const run = (groups, bucketPeriod = period) => ledger.admit({ tx: {}, organizationId: 1, actorUserId: 1, reportCode: 'COHORT_PULSE_CONFIDENCE', period: bucketPeriod, groups });

  // Same response: overlapping groups differing by 1 or 9 must be blocked and leave zero entries.
  await assert.rejects(() => run([people(1, 20), people(1, 21)]), (e) => e.code === 'PRIVACY_DIFFERENCING_BLOCKED');
  await assert.rejects(() => run([people(1, 20), people(1, 29)]), (e) => e.code === 'PRIVACY_DIFFERENCING_BLOCKED');
  assert.equal(stored.length, 0);

  // Third candidate conflicting with second (even though disjoint from first) must also be blocked.
  await assert.rejects(() => run([people(1, 20), people(100, 115), people(100, 116)]), (e) => e.code === 'PRIVACY_DIFFERENCING_BLOCKED');
  assert.equal(stored.length, 0);

  // Same response: difference >= 10 and disjoint groups are permitted.
  assert.equal((await run([people(1, 20), people(1, 30)])).recorded, 2);
  assert.equal((await run([people(200, 212)])).recorded, 1);

  // Historical comparison still blocks after prior commit.
  await assert.rejects(() => run([people(1, 22)]), (e) => e.code === 'PRIVACY_DIFFERENCING_BLOCKED');
  assert.equal(stored.length, 3);
});
