import test from 'node:test';
import assert from 'node:assert/strict';
import { runShowcaseSeed } from '../../../db/seeds/demo/seed-showcase.js';
import * as content from '../../../db/seeds/demo/showcase-content.js';

/** Just enough of a database: rows per table, found by the equality conditions the seed uses. */
function fakeDatabase() {
  const tables = {};
  const rows = (name) => (tables[name] ??= []);
  let nextId = 1;
  const add = (name, row) => { rows(name).push({ id: nextId, ...row }); nextId += 1; return nextId - 1; };
  for (const account of content.ACCOUNTS) add('users', { email_normalized: `${account}@example.test` });
  add('organizations', { public_id: '00000000-0000-4000-8000-000000000101' });
  for (const code of ['DEMO-COHORT-VISIBLE-10', 'DEMO-COHORT-SUPPRESSED-9']) add('cohorts', { organization_id: rows('organizations')[0].id, code });
  add('data_sources', { source_key: 'demo-synthetic-market' });
  const tx = { async execute(sql, params = []) {
    const insert = /^INSERT INTO (\w+) \(([^)]+)\)/.exec(sql);
    if (insert) {
      const columns = insert[2].split(', ');
      assert.equal(params.length, columns.length);
      return [{ insertId: add(insert[1], Object.fromEntries(columns.map((c, i) => [c, params[i]]))) }];
    }
    const [, column, table, where] = /^SELECT (\w+) AS found FROM (\w+) WHERE (.+) LIMIT 1$/.exec(sql);
    let used = 0;
    const conditions = where.split(' AND ').map((part) => (part.endsWith('IS NULL') ? [part.split(' ')[0], null] : [part.split(' ')[0], params[used++]]));
    // Table names are compared case-insensitively by MySQL's default collation.
    const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : (a ?? null) === b);
    const match = rows(table).find((row) => conditions.every(([c, v]) => same(row[c], v)));
    return [match ? [{ found: match[column] }] : []];
  } };
  return { tables, gateway: { withTransaction: (fn) => fn(tx) } };
}

const run = (database) => runShowcaseSeed({
  dbGateway: database.gateway, appEnv: 'development', nodeEnv: 'development', databaseName: 'learnloop_dev',
  senderRefKey: Buffer.alloc(32, 7).toString('base64url'),
});

test('every screen gets demo rows and a second run adds nothing', async () => {
  const database = fakeDatabase();
  const first = await run(database);
  for (const table of ['job_postings', 'market_reports', 'canonical_roles', 'role_skill_requirements', 'career_goals', 'skill_evidence',
    'learning_journals', 'watchlist_items', 'learning_pulses', 'support_cases', 'improvement_proposals', 'you_said_we_did_items',
    'study_groups', 'content_reports', 'audit_logs', 'taxonomy_proposals']) {
    assert.ok(first.created[table] > 0, table);
  }
  assert.deepEqual((await run(database)).created, {});
});

test('demo cohort pulses keep the privacy boundary: ten contributors shown, nine hidden', async () => {
  const database = fakeDatabase();
  await run(database);
  const contributors = (code) => {
    const cohort = database.tables.cohorts.find((c) => c.code === code).id;
    return new Set(database.tables.learning_pulses.filter((p) => p.cohort_id === cohort).map((p) => p.user_id)).size;
  };
  assert.equal(contributors('DEMO-COHORT-VISIBLE-10'), 10);
  assert.equal(contributors('DEMO-COHORT-SUPPRESSED-9'), 9);
});

test('demo postings and groups stay labelled as demo', async () => {
  const database = fakeDatabase();
  await run(database);
  assert.ok(database.tables.job_postings.every((p) => p.title.includes('SYNTHETIC_DEMO')));
  assert.ok(database.tables.study_groups.every((g) => g.name.startsWith('DEMO')));
});
