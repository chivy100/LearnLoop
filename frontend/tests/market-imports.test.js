import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';
import {
  buildInitialColumnMapping,
  collectImportRowIssues,
  createMarketImportBatchesApi,
  extractImportErrorDetails,
  formatFreshnessState,
  generateImportIdempotencyKey,
  isConfirmableBatch,
  MARKET_IMPORT_LIMITS,
  validateColumnMappingClient,
  validateImportFileClient,
} from '../src/api/market-import-model.js';

function makeClient() {
  return axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
}

function makeCsvFile(content, name = 'jobs.csv') {
  return new File([content], name, { type: 'text/csv' });
}

async function createSource(client, status = 'verified_active') {
  const payload = {
    name: `Source ${status}`,
    sourceKind: 'synthetic',
    publisherOwner: 'Synthetic Publisher',
    referenceUrl: 'https://example.test/source',
    evidenceReferenceUrl: 'https://example.test/evidence',
    geographyScope: 'vn_eligible_remote',
    legalBasis: 'Synthetic test license',
    tosAndDataRightsNotes: 'Fixture only.',
    rubric: [
      'tos_legal',
      'geography_vn_eligibility',
      'freshness_cadence',
      'valid_records',
      'cross_source_deduplication',
      'field_completeness',
      'canonical_role_skill_mapping',
      'sample_representativeness',
      'reliability_provenance',
    ].map((criterion) => ({ criterion, result: 'pass', notes: '' })),
  };
  const created = await client.post('/admin/market/data-sources', payload);
  if (status === 'verified_active') {
    await client.patch(`/admin/market/data-sources/${created.data.data.id}`, { status: 'verified_active' });
  }
  return created.data.data.id;
}

test('import model helpers validate files, alias auto-mapping, taxonomy warnings, and error details', () => {
  assert.match(generateImportIdempotencyKey(), /^[\x21-\x7e]{1,128}$/);
  assert.equal(validateImportFileClient(null), 'Vui lòng chọn tệp .csv (UTF-8) để kiểm tra.');
  assert.match(validateImportFileClient({ name: 'jobs.txt', size: 10 }), /\.csv/i);
  assert.match(validateImportFileClient({ name: 'empty.csv', size: 0 }), /đang trống/);
  assert.match(validateImportFileClient({ name: 'big.csv', size: MARKET_IMPORT_LIMITS.csvBytes + 1 }), /5\.000\.000/);
  assert.equal(validateImportFileClient({ name: 'ok.csv', size: 128 }), null);

  const mapped = buildInitialColumnMapping(['title', 'ingested_at', 'posted_at', 'provenance_url', 'custom_col']);
  assert.deepEqual(mapped, {
    title: 'title',
    ingested_at: 'collected_at',
    posted_at: 'source_published_at',
    provenance_url: 'external_ref',
    custom_col: '',
  });
  assert.equal(validateColumnMappingClient(Object.keys(mapped), mapped).valid, false);
  assert.deepEqual(buildInitialColumnMapping(['title', 'role', 'skills_raw']), { title: 'title', role: 'role', skills_raw: 'skills_raw' });
  assert.equal(validateColumnMappingClient(['a', 'b', 'c', 'd'], { a: 'title', b: 'external_ref', c: '__skip__', d: '__skip__' }).valid, true, 'several columns may be skipped');
  assert.match(validateColumnMappingClient(['a', 'b'], { a: 'title', b: '__skip__' }).error, /URL nguồn/u);
  assert.equal(
    validateColumnMappingClient(['a', 'b'], { a: 'title', b: 'title' }).valid,
    false,
  );
  assert.equal(
    validateColumnMappingClient(['a', 'b'], { a: 'title', b: 'external_ref' }).valid,
    true,
  );

  assert.equal(formatFreshnessState('').status, 'unknown');
  assert.equal(formatFreshnessState('2026-12-01').status, 'known');
  assert.equal(isConfirmableBatch({ status: 'validated', counts: { newEligible: 0, duplicateExisting: 0, duplicateInFile: 0, duplicateConflict: 0 } }), false);
  assert.equal(isConfirmableBatch({ status: 'validated', counts: { newEligible: 1 } }), true);
  assert.deepEqual(
    collectImportRowIssues([{ rowNumber: 2, status: 'invalid', errors: [{ field: 'title', code: 'REQUIRED_FIELD', message: 'Title is required' }] }]),
    [{ rowNumber: 2, status: 'invalid', field: 'title', code: 'REQUIRED_FIELD', message: 'Thiếu "Tiêu đề". Vui lòng bổ sung giá trị.' }],
  );
  assert.deepEqual(
    extractImportErrorDetails({
      response: { data: { error: { details: [{ rowNumber: 1, field: 'level', issue: 'INVALID_CAREER_LEVEL', message: 'Blocked' }] } } },
    }),
    [{ key: '1-level-INVALID_CAREER_LEVEL', rowNumber: 1, field: 'level', issue: 'INVALID_CAREER_LEVEL', message: 'Cấp độ không hợp lệ. Dùng một trong: intern, fresher, junior, mid, senior, lead_other, unspecified.' }],
  );
  assert.deepEqual(
    collectImportRowIssues([{ rowNumber: 3, status: 'new_eligible', errors: [], warnings: [{ field: 'skills_raw', code: 'SKILLS_NOT_RECOGNIZED', values: ['Cobol', 'Fortran'] }] }]).map((issue) => issue.message),
    ['Kỹ năng chưa có trong danh mục: Cobol, Fortran. Tin vẫn được nhập, chỉ không gắn các kỹ năng này.'],
  );
});

test('mock import lifecycle enforces admin auth, verified source, taxonomy match, cancel, confirm, replay, and duplicate detection', async () => {
  const client = makeClient();
  const api = createMarketImportBatchesApi(client);

  await client.post('/auth/login', { email: 'learner@example.test', password: 'fixture-only' });
  await assert.rejects(
    api.createBatch({ sourceId: '1', originalFilename: 'jobs.csv', idempotencyKey: 'learner-key' }),
    (error) => error.response?.status === 403,
  );

  await client.post('/auth/login', { email: 'platform-admin@example.test', password: 'fixture-only' });
  const candidateId = await createSource(client, 'candidate');
  await assert.rejects(
    api.createBatch({ sourceId: candidateId, originalFilename: 'jobs.csv', idempotencyKey: 'cand-key' }),
    (error) => error.response?.status === 409 && error.response?.data?.error?.code === 'DATA_SOURCE_NOT_IMPORTABLE',
  );

  const sourceId = await createSource(client, 'verified_active');

  // a role and skills are matched with the taxonomy, the rest is named; then cancel cleanly
  const key1 = 'batch-key-taxonomy-1';
  const batch1 = await api.createBatch({ sourceId, originalFilename: 'tax.csv', idempotencyKey: key1 });
  assert.equal(batch1.status, 'created');
  const taxFile = makeCsvFile('title,external_ref,role,skills\nBackend Dev,https://jobs.example.test/tax-1,Backend Engineer,"sql, Cobol"\n', 'tax.csv');
  const inspect1 = await api.previewBatch({ batchId: batch1.id, file: taxFile, idempotencyKey: key1 });
  assert.equal(inspect1.requiresMapping, true);
  assert.deepEqual(inspect1.headers, ['title', 'external_ref', 'role', 'skills']);
  const staged1 = await api.previewBatch({
    batchId: batch1.id,
    file: taxFile,
    mapping: buildInitialColumnMapping(inspect1.headers),
    idempotencyKey: key1,
  });
  assert.equal(staged1.status, 'validated');
  assert.equal(staged1.counts.newEligible, 1);
  assert.equal(staged1.previewRows[0].taxonomy.role.name, 'Backend Engineer');
  assert.deepEqual(staged1.previewRows[0].taxonomy.skills.map((skill) => skill.name), ['SQL']);
  assert.deepEqual(staged1.previewRows[0].warnings.map((warning) => warning.values), [['Cobol']]);
  const cancelled = await api.cancelBatch({ batchId: batch1.id, idempotencyKey: key1 });
  assert.deepEqual(cancelled, { id: batch1.id, status: 'cancelled', replayed: false });
  const cancelledReplay = await api.cancelBatch({ batchId: batch1.id, idempotencyKey: key1 });
  assert.equal(cancelledReplay.replayed, true);

  // Staging an already-cancelled batch must fail closed like backend classifyImportPayloadReplay
  const unStagedKey = 'batch-key-cancel-before-stage';
  const unStaged = await api.createBatch({ sourceId, originalFilename: 'cancel.csv', idempotencyKey: unStagedKey });
  await api.cancelBatch({ batchId: unStaged.id, idempotencyKey: unStagedKey });
  await assert.rejects(
    api.previewBatch({
      batchId: unStaged.id,
      file: makeCsvFile('title,external_ref\nBlocked,https://jobs.example.test/blocked\n', 'cancel.csv'),
      mapping: { title: 'title', external_ref: 'external_ref' },
      idempotencyKey: unStagedKey,
    }),
    (error) => error.response?.status === 409 && error.response?.data?.error?.code === 'IDEMPOTENCY_CONFLICT',
  );

  // duplicates, invalid rollover date, known vs unknown freshness, confirm + replay
  const key2 = 'batch-key-valid-2';
  const batch2 = await api.createBatch({ sourceId, originalFilename: 'clean.csv', idempotencyKey: key2 });
  const cleanFile = makeCsvFile([
    'title,external_ref,collected_at,source_published_at,level',
    'Platform Engineer,https://jobs.example.test/p1?utm_source=x,2026-12-20T15:00:00+07:00,2026-12-19,senior',
    'Platform Engineer,https://jobs.example.test/p1,2026-12-20T15:00:00+07:00,2026-12-19,senior',
    'No Date Engineer,https://jobs.example.test/p2,2026-12-20,,junior',
    'Bad Date Engineer,https://jobs.example.test/p3,2026-02-30,,mid',
    'Conflict A,https://jobs.example.test/c1,2026-12-20,,mid',
    'Conflict B,https://jobs.example.test/c1,2026-12-20,,mid',
  ].join('\n'), 'clean.csv');
  const staged2 = await api.previewBatch({
    batchId: batch2.id,
    file: cleanFile,
    mapping: {
      title: 'title',
      external_ref: 'external_ref',
      collected_at: 'collected_at',
      source_published_at: 'source_published_at',
      level: 'level',
    },
    idempotencyKey: key2,
  });
  assert.deepEqual(staged2.counts, {
    newEligible: 2,
    duplicateExisting: 0,
    duplicateInFile: 1,
    duplicateConflict: 2,
    invalid: 1,
  });
  await assert.rejects(
    api.confirmBatch({ batchId: batch2.id, idempotencyKey: key2, sourceKind: 'real' }),
    (error) => error.response?.status === 409 && error.response?.data?.error?.code === 'IMPORT_SOURCE_KIND_MISMATCH',
  );
  const committed = await api.confirmBatch({ batchId: batch2.id, idempotencyKey: key2, sourceKind: 'synthetic' });
  assert.deepEqual(committed, { id: batch2.id, status: 'committed', replayed: false, committedRowCount: 2, duplicateRowCount: 3 });
  const committedReplay = await api.confirmBatch({ batchId: batch2.id, idempotencyKey: key2, sourceKind: 'synthetic' });
  assert.equal(committedReplay.replayed, true);
  await assert.rejects(
    api.cancelBatch({ batchId: batch2.id, idempotencyKey: key2 }),
    (error) => error.response?.status === 409 && error.response?.data?.error?.code === 'BATCH_ALREADY_COMMITTED',
  );

  const jobs = (await client.get('/market/jobs', { params: { datasetType: 'synthetic' } })).data.data;
  const knownJob = jobs.find((job) => job.sourceUrl === 'https://jobs.example.test/p1');
  const unknownJob = jobs.find((job) => job.sourceUrl === 'https://jobs.example.test/p2');
  assert.equal(knownJob?.freshnessStatus, 'known');
  assert.equal(knownJob?.collectedAt, '2026-12-20T08:00:00.000Z');
  assert.equal(unknownJob?.freshnessStatus, 'unknown');
  assert.equal(unknownJob?.sourcePublishedAt, null);

  // re-importing p1 marks it duplicate_existing
  const key3 = 'batch-key-dup-3';
  const batch3 = await api.createBatch({ sourceId, originalFilename: 'dup.csv', idempotencyKey: key3 });
  const dupFile = makeCsvFile('title,external_ref\nPlatform Engineer,https://jobs.example.test/p1\n', 'dup.csv');
  const staged3 = await api.previewBatch({
    batchId: batch3.id,
    file: dupFile,
    mapping: { title: 'title', external_ref: 'external_ref' },
    idempotencyKey: key3,
  });
  assert.equal(staged3.counts.duplicateExisting, 1);
  assert.equal(staged3.counts.newEligible, 0);
});
