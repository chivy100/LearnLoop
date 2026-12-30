import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetPages, recallPage, rememberPage } from '../src/pages/page-memory.js';

test('a page is remembered for the same person only', () => {
  forgetPages();
  rememberPage('an', 'learner', { goals: 2 });
  assert.deepEqual(recallPage('an', 'learner'), { goals: 2 });
  assert.equal(recallPage('binh', 'learner'), null);
  rememberPage('binh', 'org', { members: 3 });
  assert.equal(recallPage('an', 'learner'), null);
});

test('signing out forgets everything, and nobody signed in recalls nothing', () => {
  rememberPage('an', 'learner', { goals: 2 });
  forgetPages();
  assert.equal(recallPage('an', 'learner'), null);
  rememberPage(null, 'learner', {});
  assert.equal(recallPage(null, 'learner'), null);
});
