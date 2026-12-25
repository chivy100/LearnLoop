import assert from 'node:assert/strict';
import test from 'node:test';
import { createHealthController } from '../../src/http/routes/health.routes.js';

async function readiness(deps) {
  const sent = {};
  const res = { status(code) { sent.status = code; return this; }, json(body) { sent.body = body; return this; }, set() { return this; }, setHeader() {} };
  await createHealthController(deps).getReadiness({ requestId: 'r' }, res);
  return [sent.status, sent.body.data.status];
}

test('readiness follows the database and the shutdown state', async () => {
  assert.deepEqual(await readiness({ checkDatabase: async () => {} }), [200, 'ready']);
  assert.deepEqual(await readiness({ checkDatabase: async () => { throw new Error('ECONNREFUSED secret'); } }), [503, 'database_unavailable']);
  assert.deepEqual(await readiness({ checkDatabase: () => new Promise(() => {}), databaseTimeoutMs: 20 }), [503, 'database_unavailable']);
  assert.deepEqual(await readiness({ getReadiness: () => false, checkDatabase: async () => {} }), [503, 'shutting_down']);
});
