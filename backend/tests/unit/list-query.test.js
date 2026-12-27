import assert from 'node:assert/strict';
import test from 'node:test';
import { parseListQuery, runListQuery, withPagination } from '../../src/shared/list-query.js';
import { sendSuccess } from '../../src/http/error-handler.js';

const spec = { search: ['name'], sorts: { name: 'name', createdAt: 'created_at' }, filters: { status: 'status' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id' };
const refused = (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR';

test('a request without list parameters keeps the existing behaviour', () => {
  assert.equal(parseListQuery(undefined, spec), null);
  assert.equal(parseListQuery({ unrelated: 'x' }, spec), null);
  assert.equal(parseListQuery({ limit: '5', cursor: 'abc' }, { ...spec, ownsPaging: false }), null);
});

test('search, filter, sort and paging become bound and allow-listed SQL', () => {
  const list = parseListQuery({ q: "50%_'; DROP", status: 'active', sortBy: 'name', sortOrder: 'asc', limit: '10', offset: '20' }, spec);
  assert.equal(list.where, 'WHERE (CONVERT(name USING utf8mb4) LIKE ?) AND CONVERT(status USING utf8mb4) = ?');
  assert.deepEqual(list.params, ["%50\\%\\_'; DROP%", 'active']);
  assert.equal(list.orderBy, 'ORDER BY name ASC, id ASC');
  assert.deepEqual([list.limit, list.offset], [10, 20]);
});

test('unknown sort fields, unsafe sizes, arrays and cursor mixing are rejected', () => {
  for (const query of [{ sortBy: 'password' }, { sortBy: 'name; --' }, { sortBy: '__proto__' }, { sortOrder: 'sideways' }, { limit: '101' }, { limit: '0' }, { offset: '-1' }, { q: ['a', 'b'] }, { q: 'x'.repeat(101) }, { q: 'a', cursor: 'abc' }]) {
    assert.throws(() => parseListQuery(query, spec), refused, JSON.stringify(query));
  }
});

test('the query is wrapped around the scoped SELECT and reports the total', async () => {
  const calls = [];
  const tx = { execute: async (sql, params) => { calls.push({ sql, params }); return [sql.startsWith('SELECT COUNT') ? [{ total: 3 }] : [{ id: 1 }, { id: 2 }]]; } };
  const result = await runListQuery(tx, 'SELECT id, name FROM t WHERE owner = ?', [7], parseListQuery({ q: 'a', limit: '2' }, spec));
  assert.match(calls[1].sql, /^SELECT \* FROM \(SELECT id, name FROM t WHERE owner = \?\) AS list_rows WHERE .* ORDER BY created_at DESC, id DESC LIMIT 2 OFFSET 0$/);
  assert.deepEqual(calls[1].params, [7, '%a%']);
  assert.deepEqual(result.pagination, { limit: 2, offset: 0, total: 3, hasMore: true });
});

test('array results carry paging into the response envelope without changing the data', () => {
  let body;
  const res = { status() { return this; }, json(value) { body = JSON.parse(JSON.stringify(value)); return this; } };
  sendSuccess(res, { data: withPagination([1, 2], { total: 2 }) });
  assert.deepEqual([body.data, body.pagination], [[1, 2], { total: 2 }]);
  sendSuccess(res, { data: [1] });
  assert.equal('pagination' in body, false);
});
