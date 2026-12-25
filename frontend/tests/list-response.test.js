import assert from 'node:assert/strict';
import test from 'node:test';
import { listOf } from '../src/api/list-response.js';

test('a paged response keeps its paging beside the list without changing the items', () => {
  const pagination = { limit: 20, offset: 0, total: 41, hasMore: true };
  const items = listOf({ data: { data: [{ id: 1 }], pagination } });
  assert.deepEqual([...items], [{ id: 1 }]);
  assert.deepEqual(items.pagination, pagination);
});

test('responses without paging, or that are not lists, pass through', () => {
  const list = [{ id: 1 }];
  assert.equal(listOf({ data: { data: list } }), list);
  assert.deepEqual(listOf({ data: { data: { id: 2 }, pagination: {} } }), { id: 2 });
  assert.deepEqual(listOf(undefined), []);
});
