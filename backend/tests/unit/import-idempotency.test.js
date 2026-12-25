import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  assertImportCreateReplay,
  classifyImportConfirm,
  classifyImportCancel,
  classifyImportPayloadReplay,
  createImportPayloadFingerprint,
  normalizeImportIdempotencyKey,
  normalizeImportOriginalFilename,
} from '../../src/modules/market/import-idempotency.js';

const fileSha256 = createHash('sha256').update('title\nEngineer\n', 'utf8').digest('hex');

function createBatch(overrides = {}) {
  return {
    id: '71',
    dataSourceId: '17',
    uploadedByUserId: '9',
    originalFilename: 'jobs.csv',
    idempotencyKey: 'batch-key-71',
    status: 'created',
    fileSizeBytes: 0,
    payloadFingerprint: null,
    payloadFingerprintVersion: null,
    ...overrides,
  };
}

test('fingerprints bind raw file digest, source, mapping and duplicate policy deterministically', () => {
  const first = createImportPayloadFingerprint({
    sourceId: '17', fileSha256, mapping: { title: 'title', role: 'role' }, duplicatePolicy: 'create_only',
  });
  const reordered = createImportPayloadFingerprint({
    sourceId: '17', fileSha256, mapping: { role: 'role', title: 'title' }, duplicatePolicy: 'create_only',
  });
  assert.equal(first, reordered);
  assert.equal(
    createImportPayloadFingerprint({ sourceId: '17', fileSha256, mapping: { collected: 'ingested_at' } }),
    createImportPayloadFingerprint({ sourceId: '17', fileSha256, mapping: { collected: 'collected_at' } }),
  );
  assert.notEqual(first, createImportPayloadFingerprint({ sourceId: '18', fileSha256 }));
  assert.notEqual(first, createImportPayloadFingerprint({ sourceId: '17', fileSha256: '0'.repeat(64) }));
  assert.notEqual(first, createImportPayloadFingerprint({
    sourceId: '17', fileSha256, mapping: { title: 'role', role: 'title' }, duplicatePolicy: 'create_only',
  }));
});

test('stage-one same-key retry reuses only the same actor and source batch', () => {
  const batch = createBatch();
  assert.deepEqual(assertImportCreateReplay(batch, { actorUserId: '9', sourceId: '17', originalFilename: 'jobs.csv' }), {
    kind: 'EXISTING_BATCH', batchId: '71',
  });
  for (const request of [
    { actorUserId: '10', sourceId: '17', originalFilename: 'jobs.csv' },
    { actorUserId: '9', sourceId: '18', originalFilename: 'jobs.csv' },
    { actorUserId: '9', sourceId: '17', originalFilename: 'other.csv' },
  ]) {
    assert.throws(
      () => assertImportCreateReplay(batch, request),
      (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
    );
  }
});

test('first preview binds once, exact retry replays, and changed or legacy unbound payload conflicts', () => {
  const fingerprint = createImportPayloadFingerprint({ sourceId: '17', fileSha256 });
  assert.deepEqual(classifyImportPayloadReplay(createBatch(), {
    actorUserId: '9', sourceId: '17', payloadFingerprint: fingerprint,
  }), { kind: 'BIND_FIRST_PAYLOAD', batchId: '71' });

  const bound = createBatch({
    fileSizeBytes: Buffer.byteLength('title\nEngineer\n'),
    payloadFingerprint: fingerprint,
    payloadFingerprintVersion: 1,
  });
  assert.deepEqual(classifyImportPayloadReplay(bound, {
    actorUserId: '9', sourceId: '17', payloadFingerprint: fingerprint,
  }), { kind: 'REPLAY', batchId: '71' });
  assert.throws(
    () => classifyImportPayloadReplay(bound, {
      actorUserId: '9', sourceId: '17', payloadFingerprint: '0'.repeat(64),
    }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
  assert.throws(
    () => classifyImportPayloadReplay(createBatch({ fileSizeBytes: 18 }), {
      actorUserId: '9', sourceId: '17', payloadFingerprint: fingerprint,
    }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('fingerprint rejects invalid mapping and non-Create-only policy values', () => {
  assert.throws(() => createImportPayloadFingerprint({ sourceId: '17', fileSha256, mapping: ['bad'] }), /mapping/i);
  assert.throws(() => createImportPayloadFingerprint({ sourceId: '17', fileSha256, duplicatePolicy: 'delete' }), /policy/i);
  assert.throws(() => createImportPayloadFingerprint({ sourceId: '17', fileSha256, duplicatePolicy: 'update' }), /policy/i);
});

test('filename metadata is bounded and path components are discarded', () => {
  assert.equal(normalizeImportOriginalFilename('C:\\fakepath\\jobs.csv'), 'jobs.csv');
  assert.throws(() => normalizeImportOriginalFilename('  '), /filename/i);
  assert.throws(() => normalizeImportOriginalFilename('a'.repeat(256)), /filename/i);
  assert.throws(() => normalizeImportOriginalFilename('bad\u0000name.csv'), /filename/i);
});

test('idempotency keys follow the schema safe ASCII boundary without trimming or case folding', () => {
  assert.equal(normalizeImportIdempotencyKey('Batch-Key-ABC'), 'Batch-Key-ABC');
  for (const invalid of ['', 'x'.repeat(129), 'two words', 'ключ']) {
    assert.throws(() => normalizeImportIdempotencyKey(invalid), (error) => error.code === 'VALIDATION_ERROR');
  }
});

test('Confirm reuses the lifecycle key and only replays a completed owned batch', () => {
  const validated = createBatch({ status: 'validated', fileSizeBytes: 18 });
  assert.deepEqual(classifyImportConfirm({ batch: validated, actorUserId: '9', idempotencyKey: 'batch-key-71' }), {
    kind: 'CONFIRM', batchId: '71',
  });
  assert.deepEqual(classifyImportConfirm({
    batch: { ...validated, status: 'committed' }, actorUserId: '9', idempotencyKey: 'batch-key-71',
  }), { kind: 'REPLAY', batchId: '71', status: 'committed' });
  assert.throws(
    () => classifyImportConfirm({ batch: validated, actorUserId: '10', idempotencyKey: 'batch-key-71' }),
    (error) => error.statusCode === 404,
  );
  assert.throws(
    () => classifyImportConfirm({ batch: validated, actorUserId: '9', idempotencyKey: 'different-key' }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('Cancel only accepts owned, keyed, non-committed batches and replays cancellation', () => {
  const validated = createBatch({ status: 'validated', fileSizeBytes: 18 });
  assert.deepEqual(classifyImportCancel({ batch: validated, actorUserId: '9', idempotencyKey: 'batch-key-71' }), {
    kind: 'CANCEL', batchId: '71',
  });
  assert.deepEqual(classifyImportCancel({
    batch: { ...validated, status: 'cancelled' }, actorUserId: '9', idempotencyKey: 'batch-key-71',
  }), { kind: 'REPLAY', batchId: '71', status: 'cancelled' });
  assert.throws(
    () => classifyImportCancel({ batch: { ...validated, status: 'committed' }, actorUserId: '9', idempotencyKey: 'batch-key-71' }),
    (error) => error.statusCode === 409 && error.code === 'BATCH_ALREADY_COMMITTED',
  );
  assert.throws(
    () => classifyImportCancel({ batch: validated, actorUserId: '10', idempotencyKey: 'batch-key-71' }),
    (error) => error.statusCode === 404,
  );
});
