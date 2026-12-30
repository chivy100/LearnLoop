import assert from 'node:assert/strict';
import test from 'node:test';
import { arrivals, glideDistance } from '../src/components/arrivals.js';

const element = (loading = false) => ({ nodeType: 1, matches: () => loading, querySelector: () => null });
const record = (target, added = [], removed = []) => ({ target, addedNodes: added, removedNodes: removed });

test('what replaces a placeholder is reported with what left, even across two records', () => {
  const panel = {}; const content = element(); const waiting = element(true);
  assert.deepEqual(arrivals([record(panel, [], [waiting]), record(panel, [content])]), [{ left: [waiting], arrived: [content], next: null, target: panel }]);
});

test('ordinary changes, and a placeholder replacing content, are left alone', () => {
  const panel = {};
  assert.deepEqual(arrivals([record(panel, [element()], [element()])]), []);
  assert.deepEqual(arrivals([record(panel, [element(true)], [element(true)])])[0].arrived, []);
  const after = element(); const waiting = element(true);
  assert.deepEqual(arrivals([{ ...record(panel, [], [waiting]), nextSibling: after }, record({}, [element()])]), [{ left: [waiting], arrived: [], next: after, target: panel }]);
});

test('content below glides only for a difference worth seeing', () => {
  assert.equal(glideDistance(300, 100), 200);
  assert.equal(glideDistance(100, 300), -200);
  assert.equal(glideDistance(100, 102), 0);
  assert.equal(glideDistance(100, 2000), 0);
});
