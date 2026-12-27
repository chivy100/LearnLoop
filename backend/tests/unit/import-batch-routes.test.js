import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createFoundationApp } from '../../src/http/app.js';
import { createMarketImportBatchRouter } from '../../src/modules/market/market-import-batch.routes.js';

test('create and multipart preview routes pass auth, idempotency and parsed bounded CSV to the service', async (t) => {
  const seen = [];
  const service = {
    async create(input) {
      seen.push({ kind: 'create', ...input });
      return { batchId: '42', replayed: false, status: 'created' };
    },
    async preview(input) {
      seen.push({ kind: 'preview', ...input });
      return {
        batchId: input.batchId,
        status: 'created',
        headers: input.csvImport.headers,
        sampleRows: input.csvImport.rows.slice(0, 10),
        totalRows: input.csvImport.rowCount,
        requiresMapping: true,
        replayed: false,
      };
    },
    async cancel(input) {
      seen.push({ kind: 'cancel', ...input });
      return { batchId: input.batchId, status: 'cancelled', replayed: false };
    },
    async confirm(input) {
      seen.push({ kind: 'confirm', ...input });
      return { batchId: input.batchId, status: 'committed', replayed: false };
    },
  };
  const app = createFoundationApp({
    config: { APP_ENV: 'test', TRUST_PROXY: false },
    registerRoutes(application) {
      application.use('/api/v1/admin/market/import-batches', createMarketImportBatchRouter({
        service,
        authenticateMiddleware(req, _res, next) {
          req.auth = { userId: '7', platformRoles: ['platform_admin'] };
          next();
        },
      }));
    },
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/admin/market/import-batches`;

  const createResponse = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-42' },
    body: JSON.stringify({ sourceId: '17', originalFilename: 'jobs.csv' }),
  });
  assert.equal(createResponse.status, 201);
  assert.deepEqual((await createResponse.json()).data, { id: '42', status: 'created' });

  const body = new FormData();
  body.append('file', new Blob(['title,collected_at\nPlatform Engineer,2026-12-20\n'], { type: 'text/csv' }), 'jobs.csv');
  const previewResponse = await fetch(`${base}/42/preview`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'create-42' },
    body,
  });
  assert.equal(previewResponse.status, 200);
  const preview = (await previewResponse.json()).data;
  assert.equal(preview.requiresMapping, true);
  assert.deepEqual(preview.headers, ['title', 'collected_at']);
  assert.deepEqual(preview.sampleRows, [['Platform Engineer', '2026-12-20']]);
  assert.equal(seen[0].authContext.userId, '7');
  assert.equal(seen[0].idempotencyKey, 'create-42');
  assert.equal(seen[1].batchId, '42');
  assert.equal(seen[1].csvImport.fileSha256.length, 64);
  assert.equal(seen[1].csvImport.rowCount, 1);

  const confirmResponse = await fetch(`${base}/42/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-42' },
    body: JSON.stringify({ sourceKind: 'real' }),
  });
  assert.equal(confirmResponse.status, 200);
  assert.deepEqual((await confirmResponse.json()).data, { id: '42', status: 'committed', replayed: false });
  assert.equal(seen[2].kind, 'confirm');
  assert.equal(seen[2].sourceKind, 'real');
  assert.equal(seen[2].authContext.userId, '7');
  assert.equal(seen[2].requestId?.length, 36);
  for (const body of [{}, { sourceKind: 'demo' }, { sourceKind: 'real', updateExisting: true }]) {
    const invalidConfirmResponse = await fetch(`${base}/42/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-42' },
      body: JSON.stringify(body),
    });
    assert.equal(invalidConfirmResponse.status, 422);
  }
  assert.equal(seen.length, 3);

  const cancelResponse = await fetch(`${base}/42/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-42' },
    body: '{}',
  });
  assert.equal(cancelResponse.status, 200);
  assert.deepEqual((await cancelResponse.json()).data, { id: '42', status: 'cancelled', replayed: false });
  assert.equal(seen[3].kind, 'cancel');
  assert.equal(seen[3].authContext.userId, '7');
  assert.equal(seen[3].requestId?.length, 36);
});
