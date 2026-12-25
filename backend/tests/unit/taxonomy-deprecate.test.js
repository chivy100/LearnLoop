import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaxonomyRepository } from '../../src/modules/market/taxonomy.repository.js';

// Runs the UPDATE's own WHERE clause (id = ? AND id <> ?) against one active row.
function oneActiveRow(id) {
  const execute = async (sql, params = []) => {
    if (sql.startsWith('UPDATE')) return [{ affectedRows: params[1] === id && params[2] !== id ? 1 : 0 }];
    return [[{ id: 9 }]];
  };
  return { execute };
}

test('a term can be deprecated with or without a replacement', async () => {
  const dbGateway = { withTransaction: (work) => work(oneActiveRow(4)), query: async () => [[]] };
  const repository = createTaxonomyRepository({ dbGateway });
  for (const kind of ['role', 'skill']) {
    for (const replacementId of [null, 9]) {
      const result = await dbGateway.withTransaction((tx) => repository.deprecate(tx, kind, 4, replacementId));
      assert.deepEqual(result, { id: 4, status: 'deprecated', replacementId });
    }
  }
});
