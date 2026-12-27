import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSkillMatcher } from '../../src/modules/market/providers/skill-matching.js';
import { classifyItRole } from '../../src/modules/market/providers/provider-contract.js';
import { normalizeArbeitnowJobs } from '../../src/modules/market/providers/arbeitnow.adapter.js';

const match = buildSkillMatcher([
  { id: 1, term: 'Java' }, { id: 2, term: 'JavaScript' }, { id: 3, term: 'SQL' }, { id: 4, term: 'C++' },
  { id: 5, term: 'Node.js' }, { id: 5, term: 'nodejs' }, { id: 6, term: 'React' }, { id: 7, term: '.NET' },
]);
const found = (text) => [...match(text)].sort((a, b) => a - b);

test('approved skill names and aliases are found as whole terms', () => {
  assert.deepEqual(found('We use Java, C++ and Node.js. SQL required.'), [1, 3, 4, 5]);
  assert.deepEqual(found('NODEJS / javascript, ASP.NET'), [2, 5]);
  assert.deepEqual(found('Senior .NET developer (React)'), [6, 7]);
});

test('a one-letter skill counts only as a tag, never as a letter in a sentence', () => {
  const letters = buildSkillMatcher([{ id: 1, term: 'C' }, { id: 2, term: 'R' }, { id: 3, term: 'C++' }, { id: 4, term: 'Go' }]);
  const seen = (text, tags) => [...letters(text, tags)].sort((a, b) => a - b);
  assert.deepEqual(seen('Plan C for the C-level. R & D in vitamin C, ready to go. Written in C++.'), [3]);
  assert.deepEqual(seen('Statistician', ['R', 'c', 'Excel']), [1, 2]);
  assert.deepEqual(seen('Backend developer (Go)', []), [4]);
});

test('a skill inside another word, or a plain English word, is not counted', () => {
  assert.deepEqual(found('NoSQL stores and javascripting'), []);
  assert.deepEqual(found('You react quickly to incidents'), []);
  assert.deepEqual(found(''), []);
  assert.deepEqual(found(null), []);
});

test('data engineer titles keep their own role, other data work stays in Data / AI', () => {
  assert.equal(classifyItRole('Senior Data Engineer').roleName, 'Data Engineer');
  assert.equal(classifyItRole('Data Platform Engineer').roleName, 'Data Engineer');
  assert.equal(classifyItRole('Machine Learning Engineer').roleName, 'Data / AI Engineer');
});

test('an adapter keeps the full posting text for matching, not only the stored summary', () => {
  const [job] = normalizeArbeitnowJobs({ data: [{ slug: 'a', title: 'Software Engineer', company_name: 'X', location: 'Berlin', tags: [], url: 'https://www.arbeitnow.com/jobs/a', description: `<p>${'filler '.repeat(400)}</p><ul><li>Kubernetes</li></ul>` }] });
  assert.match(job.matchText, /Kubernetes/);
  assert.doesNotMatch(job.descriptionSummary, /Kubernetes/);
});
