import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { pageCount } from '../src/features/dashboard/page-count.js';

const read = (name) => fs.readFileSync(new URL(`../src/features/dashboard/${name}.jsx`, import.meta.url), 'utf8');

test('a count from a partial page is marked as having more', () => {
  assert.equal(pageCount(25, true), '25+');
  assert.equal(pageCount(3, false), 3);
  assert.equal(pageCount(0, undefined), 0);
  assert.equal(pageCount(20, 41), '20+');
});

test('dashboards that count one page of a paginated list use the marker', () => {
  for (const name of ['InstructorDashboard', 'OrgAdminDashboard']) {
    assert.match(read(name), /pageCount\(cases\.length, data\.casesPage\.pagination\?\.hasMore\)/);
  }
  assert.match(read('PlatformDashboard'), /pageCount\(modItems\.length/);
  assert.match(read('PlatformDashboard'), /pageCount\(sources\.length, data\.sourcesPage\.nextAfter\)/);
});

test('dashboard totals come from the Backend count, not from the first page', async () => {
  const { fetchListTotal } = await import('../src/api/list-total.js');
  const calls = [];
  const client = { get: async (path, options) => { calls.push([path, options.params]); return { data: { data: [{}], pagination: { total: 57 } } }; } };
  assert.equal(await fetchListTotal(client, '/growth/skills', { sortBy: 'name' }), 57);
  assert.deepEqual(calls, [['/growth/skills', { sortBy: 'name', limit: 1 }]]);
  assert.equal(await fetchListTotal({ get: async () => ({ data: { data: [] } }) }, '/x', {}), null);
});

test('role distribution uses the totals for every member, including roles missing from the first page', async () => {
  const { countMemberRoles } = await import('../src/pages/dashboard-model.js');
  const bars = countMemberRoles([{ roles: ['learner'] }], { learner: 140, mentor: 2 });
  assert.deepEqual(bars.map((bar) => [bar.key, bar.value]), [['learner', 140], ['mentor', 2]]);
});
