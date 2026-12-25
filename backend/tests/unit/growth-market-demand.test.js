import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMarketDemand } from '../../src/modules/growth/market-demand.js';

function fakeTx(totals) {
  return { async execute(statement, params) {
    const kind = params[1];
    if (statement.startsWith('SELECT COUNT(*)')) return [[{ total: totals[kind] ?? 0 }]];
    return [kind === 'real' ? [{ id: 1, name: 'Python', postings: 6 }, { id: 2, name: 'SQL', postings: 2 }] : [{ id: 2, name: 'SQL', postings: 1 }]];
  } };
}

test('real and demo demand are counted apart, marked against the learner profile', async () => {
  const demand = await loadMarketDemand(fakeTx({ real: 8, synthetic: 2 }), { roleId: 3, requirements: [{ canonical_skill_id: 2 }], userSkills: [{ canonical_skill_id: 1 }] });
  assert.equal(demand.real.sampleSize, 8);
  assert.deepEqual(demand.real.skills.map((s) => [s.name, s.sharePct, s.inProfile, s.required]), [['Python', 75, true, false], ['SQL', 25, false, true]]);
  assert.deepEqual([demand.demo.sampleSize, demand.demo.skills[0].sharePct], [2, 50]);
});

test('without real postings the demo demand is still there', async () => {
  const demand = await loadMarketDemand(fakeTx({ synthetic: 2 }), { roleId: 3, requirements: [], userSkills: [] });
  assert.deepEqual(demand.real, { sampleSize: 0, skills: [] });
  assert.equal(demand.demo.sampleSize, 2);
});
