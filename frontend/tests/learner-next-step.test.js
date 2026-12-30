import assert from 'node:assert/strict';
import test from 'node:test';
import { learnerNextStep } from '../src/pages/dashboard-model.js';

const step = (input) => learnerNextStep({ activeGoals: 1, roadmaps: [{ id: 1 }], items: [], ...input }).step;

test('someone without a goal starts with a goal, then with a roadmap', () => {
  assert.equal(step({ roadmaps: [], activeGoals: 0 }), 'goal');
  assert.equal(step({ roadmaps: [] }), 'roadmap');
});

test('a roadmap leads to its first open milestone', () => {
  assert.equal(step({}), 'milestone');
  const items = [{ id: 1, status: 'completed' }, { id: 2, status: 'not_started' }, { id: 3, status: 'in_progress' }];
  assert.equal(learnerNextStep({ activeGoals: 1, roadmaps: [{}], items }).item.id, 3);
  assert.equal(step({ items: [{ status: 'blocked' }] }), 'learning');
  assert.equal(step({ items: [{ status: 'completed' }, { status: 'skipped' }] }), 'done');
});

test('nothing is guessed from a list that did not arrive', () => {
  assert.equal(step({ roadmaps: undefined }), 'unknown');
  assert.equal(step({ roadmaps: [], activeGoals: null }), 'unknown');
  assert.equal(step({ items: undefined }), 'unknown');
  assert.equal(step({ items: [{ status: 'completed' }], hasMoreItems: true }), 'unknown');
});
