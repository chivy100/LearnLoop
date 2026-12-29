import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketSourceRepository } from '../../src/modules/market/source-governance.repository.js';
import { createTaxonomyRepository } from '../../src/modules/market/taxonomy.repository.js';

/** A gateway whose first transaction is chosen as the deadlock victim. */
function flakyGateway() {
  const gateway = {
    attempts: 0,
    async withTransaction(callback) {
      gateway.attempts += 1;
      if (gateway.attempts === 1) throw Object.assign(new Error('Deadlock found'), { errno: 1213 });
      return callback({ execute: async () => [[{ id: 7 }]] });
    },
  };
  return gateway;
}

for (const [name, create] of [['market source', createMarketSourceRepository], ['taxonomy', createTaxonomyRepository]]) {
  test(`${name} reads run again after a deadlock, writes do not`, async () => {
    const read = flakyGateway();
    assert.equal(await create({ dbGateway: read }).withPlatformAdmin('7', async () => 'done', { retrySafe: true }), 'done');
    assert.equal(read.attempts, 2);

    const write = flakyGateway();
    await assert.rejects(create({ dbGateway: write }).withPlatformAdmin('7', async () => 'done'), { statusCode: 503 });
    assert.equal(write.attempts, 1);
  });
}
