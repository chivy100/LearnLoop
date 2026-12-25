import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { planReferenceImport } from '../../src/modules/market/reference-skills.js';

const reference = JSON.parse(await readFile(new URL('../../../db/reference/it-skills.json', import.meta.url), 'utf8'));

test('the reference list only adds what the taxonomy lacks', () => {
  const plan = planReferenceImport({ skills: [{ name: 'JavaScript', code: 'demo-javascript' }, { name: 'SQL', code: 'demo-sql' }], aliases: [{ alias: 'MySQL' }] }, reference);
  assert.ok(!plan.skills.some((s) => ['JavaScript', 'SQL'].includes(s.name)));
  assert.ok(plan.skills.some((s) => s.name === 'Python'));
  assert.ok(!plan.aliases.some((a) => a.alias === 'MySQL'));
  assert.ok(plan.aliases.some((a) => a.alias === 'PostgreSQL' && a.skillName === 'SQL'));
});

test('importing twice adds nothing the second time', () => {
  const first = planReferenceImport({ skills: [], aliases: [] }, reference);
  const second = planReferenceImport({ skills: first.skills, aliases: first.aliases.map((a) => ({ alias: a.alias })) }, reference);
  assert.deepEqual(second, { skills: [], aliases: [] });
});
