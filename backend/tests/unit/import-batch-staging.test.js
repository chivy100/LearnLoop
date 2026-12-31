import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketImportBatchService } from '../../src/modules/market/import-batch.service.js';
import { createMarketImportBatchRepository } from '../../src/modules/market/import-batch.repository.js';

function setup({ admin = true, adminIds = ['7'], sourceStatus = 'verified_active', existingPostings = [], auditFailure = null, postingFailure = null } = {}) {
  const allowedAdmins = new Set((admin ? adminIds : []).map(String));
  const state = {
    source: { id: '17', status: sourceStatus, sourceKind: 'real', geographyDefault: 'vn_onsite_hybrid' },
    batches: new Map(),
    rows: new Map(),
    existingPostings: structuredClone(existingPostings),
    postings: [],
    skillLinks: [],
    reports: [],
    taxonomy: {
      roles: [
        { id: '3', code: 'backend-engineer', name: 'Backend Engineer', domainTrack: 'software_engineering' },
        { id: '4', code: 'devops-cloud', name: 'DevOps / Cloud Engineer', domainTrack: 'cloud_infrastructure' },
      ],
      skillTerms: [
        { id: '11', name: 'React', term: 'React' }, { id: '11', name: 'React', term: 'ReactJS' },
        { id: '12', name: 'C', term: 'C' }, { id: '13', name: 'C++', term: 'C++' }, { id: '14', name: 'SQL', term: 'SQL' },
      ],
    },
    nextId: 1,
  };
  const repository = {
    async withPlatformAdmin(actorUserId, callback) {
      if (!allowedAdmins.has(String(actorUserId))) {
        const error = new Error('forbidden');
        error.statusCode = 403;
        error.code = 'FORBIDDEN';
        throw error;
      }
      const snapshot = structuredClone(state);
      try {
        return await callback({}, String(actorUserId));
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    },
    async findSource(_tx, sourceId) {
      return String(sourceId) === state.source.id ? { ...state.source } : null;
    },
    async findByIdempotencyKey(_tx, key) {
      return [...state.batches.values()].find((batch) => batch.idempotencyKey === key) ?? null;
    },
    async insertCreated(_tx, input) {
      if ([...state.batches.values()].some((batch) => batch.idempotencyKey === input.idempotencyKey)) {
        const error = new Error('duplicate key');
        error.code = 'ER_DUP_ENTRY';
        throw error;
      }
      const id = String(state.nextId++);
      state.batches.set(id, {
        id,
        dataSourceId: input.sourceId,
        uploadedByUserId: input.actorUserId,
        idempotencyKey: input.idempotencyKey,
        originalFilename: input.originalFilename,
        fileSizeBytes: 0,
        rowCount: 0,
        status: 'created',
        payloadFingerprint: null,
        payloadFingerprintVersion: null,
      });
      state.rows.set(id, []);
      return id;
    },
    async findBatchById(_tx, id) { return state.batches.get(String(id)) ?? null; },
    async findExistingPostingsBySourceUrls(_tx, sourceId, urls) {
      return [...state.existingPostings, ...state.postings].filter((posting) => String(posting.dataSourceId) === String(sourceId)
        && urls.includes(posting.sourceUrl));
    },
    async findStagedRows(_tx, id) { return state.rows.get(String(id)) ?? []; },
    async loadTaxonomy() { return structuredClone(state.taxonomy); },
    async linkPostingSkills(_tx, _batchId, links) { state.skillLinks.push(...structuredClone(links)); },
    async insertImportReport(_tx, report) { state.reports.push(structuredClone(report)); },
    async insertPostings(_tx, rows) {
      if (postingFailure) throw postingFailure;
      state.postings.push(...structuredClone(rows));
    },
    async commitBatch(_tx, id, { committedRowNumbers, duplicateRowNumbers }) {
      const rows = state.rows.get(String(id)) ?? [];
      for (const rowNumber of new Set(duplicateRowNumbers ?? [])) {
        const row = rows.find((item) => item.rowNumber === rowNumber);
        if (!row || row.validationStatus !== 'valid') {
          const error = new Error('import row state changed');
          error.statusCode = 409;
          error.code = 'BATCH_STATE_CHANGED';
          throw error;
        }
        row.validationStatus = 'duplicate_skipped';
      }
      for (const rowNumber of new Set(committedRowNumbers ?? [])) {
        const row = rows.find((item) => item.rowNumber === rowNumber);
        if (!row || row.validationStatus !== 'valid') {
          const error = new Error('import row state changed');
          error.statusCode = 409;
          error.code = 'BATCH_STATE_CHANGED';
          throw error;
        }
        row.validationStatus = 'committed';
      }
      const batch = state.batches.get(String(id));
      if (!batch || batch.status !== 'validated' || !batch.payloadFingerprint) {
        const error = new Error('batch state changed');
        error.code = 'BATCH_STATE_CHANGED';
        throw error;
      }
      batch.status = 'committed';
      return { committedRowCount: committedRowNumbers.length, duplicateRowCount: duplicateRowNumbers.length };
    },
    async stageMappedRows(_tx, id, input) {
      const batch = state.batches.get(String(id));
      if (batch.status !== 'created' || batch.payloadFingerprint !== null) {
        const error = new Error('state changed');
        error.statusCode = 409;
        error.code = 'BATCH_NOT_PREVIEWABLE';
        throw error;
      }
      state.rows.set(String(id), input.rows.map((row, index) => ({ rowNumber: index + 1, ...structuredClone(row) })));
      Object.assign(batch, {
        fileSizeBytes: input.fileSizeBytes,
        rowCount: input.rowCount,
        status: 'validated',
        payloadFingerprint: input.payloadFingerprint,
        payloadFingerprintVersion: input.fingerprintVersion,
      });
    },
    async cancelBatch(_tx, id, expectedStatus) {
      const batch = state.batches.get(String(id));
      if (!batch || batch.status !== expectedStatus) {
        const error = new Error('batch state changed');
        error.statusCode = 409;
        error.code = 'BATCH_NOT_CANCELLABLE';
        throw error;
      }
      batch.status = 'cancelled';
      return { batchId: String(id), status: 'cancelled' };
    },
  };
  const auditCalls = [];
  const auditWriter = { async record(event) {
    auditCalls.push(event);
    const currentAuditFailure = typeof auditFailure === 'function' ? auditFailure() : auditFailure;
    if (currentAuditFailure) throw currentAuditFailure;
  } };
  return { service: createMarketImportBatchService({ repository, auditWriter }), repository, state, auditCalls };
}

const createPayload = {
  authContext: { userId: '7' },
  payload: { sourceId: '17', originalFilename: 'jobs.csv' },
  idempotencyKey: 'create-1',
};

function csvImport({ rows = [['Platform Engineer', '2026-12-20', 'https://jobs.example.test/1']], fileSha256 = 'a'.repeat(64) } = {}) {
  return {
    headers: ['title', 'collected_at', 'external_ref'],
    rows,
    rowCount: rows.length,
    byteLength: 128,
    fileSha256,
    fields: { mapping: JSON.stringify({ title: 'title', collected_at: 'collected_at', external_ref: 'external_ref' }) },
  };
}

test('creates a durable staging batch and replays only an identical actor/source/filename key', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  assert.deepEqual(created, { batchId: '1', replayed: false, status: 'created' });
  assert.equal(state.batches.size, 1);

  const replay = await service.create(createPayload);
  assert.deepEqual(replay, { batchId: '1', replayed: true, status: 'created' });
  await assert.rejects(
    service.create({ ...createPayload, payload: { ...createPayload.payload, originalFilename: 'other.csv' } }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(state.batches.size, 1);
});

test('refuses non-admin and non-importable source before creating a batch', async () => {
  const blockedAdmin = setup({ admin: false });
  await assert.rejects(blockedAdmin.service.create(createPayload), (error) => error.statusCode === 403);
  assert.equal(blockedAdmin.state.batches.size, 0);

  const blockedSource = setup({ sourceStatus: 'candidate' });
  await assert.rejects(blockedSource.service.create(createPayload), (error) => error.code === 'DATA_SOURCE_NOT_IMPORTABLE');
  assert.equal(blockedSource.state.batches.size, 0);
});

test('previews headers without mapping, then durably stages mapped rows without touching live postings', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  const inspect = await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: { ...csvImport(), fields: {}, rowCount: 1 },
  });
  assert.equal(inspect.requiresMapping, true);
  assert.deepEqual(inspect.headers, ['title', 'collected_at', 'external_ref']);
  assert.equal(state.rows.get('1').length, 0);
  assert.equal(state.batches.get('1').status, 'created');

  const staged = await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport(),
  });
  assert.equal(staged.status, 'validated');
  assert.equal(staged.stagedRows, 1);
  assert.equal(state.rows.get('1').length, 1);
  assert.equal(state.rows.get('1')[0].status, 'new_eligible');
  assert.equal(state.rows.get('1')[0].canonicalUrl, 'https://jobs.example.test/1');
  assert.equal(staged.counts.newEligible, 1);
  assert.equal(state.batches.get('1').payloadFingerprintVersion, 1);
});

test('accepts an identical mapped preview retry and rejects changed bytes without rewriting staged rows', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  const first = csvImport();
  await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: first });
  const replay = await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: first });
  assert.equal(replay.replayed, true);
  assert.equal(state.rows.get('1').length, 1);

  await assert.rejects(
    service.preview({
      authContext: createPayload.authContext,
      batchId: created.batchId,
      idempotencyKey: createPayload.idempotencyKey,
      csvImport: csvImport({ rows: [['Changed title', '2026-12-20', 'https://jobs.example.test/1']], fileSha256: 'b'.repeat(64) }),
    }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(state.rows.get('1').length, 1);
  assert.equal(state.rows.get('1')[0].mapped.title, 'Platform Engineer');
});

test('binds preview to the authenticated batch owner and exact idempotency key', async () => {
  const { service } = setup();
  const created = await service.create(createPayload);
  await assert.rejects(
    service.preview({ authContext: { userId: '8' }, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() }),
    (error) => error.statusCode === 403,
  );
  await assert.rejects(
    service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: 'wrong', csvImport: csvImport() }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('existing same-source URL is skipped and reports content difference without mutation', async () => {
  const { service, state } = setup({ existingPostings: [{
    dataSourceId: '17', sourceUrl: 'https://jobs.example.test/1', title: 'Old title', locationLabel: 'Hanoi', descriptionSummary: 'Old description',
  }] });
  const created = await service.create(createPayload);
  const preview = await service.preview({
    authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport(),
  });
  assert.equal(preview.counts.duplicateExisting, 1);
  assert.equal(preview.counts.newEligible, 0);
  assert.equal(preview.previewRows[0].status, 'duplicate_existing');
  assert.equal(preview.previewRows[0].contentDiffers, true);
  assert.equal(state.existingPostings[0].title, 'Old title');
});

test('cancellation is owner/key bound, terminal, idempotent, and audited in the same transaction', async () => {
  const { service, state, auditCalls } = setup();
  const created = await service.create(createPayload);
  await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });

  const result = await service.cancel({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    requestId: '22222222-2222-4222-8222-222222222222',
  });
  assert.deepEqual(result, { batchId: created.batchId, status: 'cancelled', replayed: false });
  assert.equal(state.batches.get(created.batchId).status, 'cancelled');
  assert.equal(auditCalls.length, 1);
  assert.equal(auditCalls[0].actionCode, 'MARKET_IMPORT_BATCH_CANCELLED');
  assert.equal(auditCalls[0].targetRef, created.batchId);
  assert.equal(auditCalls[0].metadata.previousStatus, 'validated');

  const replay = await service.cancel({ ...createPayload, batchId: created.batchId });
  assert.deepEqual(replay, { batchId: created.batchId, status: 'cancelled', replayed: true });
  assert.equal(auditCalls.length, 1);
  await assert.rejects(
    service.cancel({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: 'wrong-key' }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('cancellation refuses a committed batch and rolls back when audit fails', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });
  state.batches.get(created.batchId).status = 'committed';
  await assert.rejects(
    service.cancel({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error.statusCode === 409 && error.code === 'BATCH_ALREADY_COMMITTED',
  );

  const auditFailure = new Error('audit unavailable');
  const audited = setup({ auditFailure });
  const second = await audited.service.create(createPayload);
  await audited.service.preview({ authContext: createPayload.authContext, batchId: second.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });
  await assert.rejects(
    audited.service.cancel({ authContext: createPayload.authContext, batchId: second.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error === auditFailure,
  );
  assert.equal(audited.state.batches.get(second.batchId).status, 'validated');
});

test('Confirm atomically projects taxonomy-free rows, commits batch, audits, and replays without duplicate postings', async () => {
  const { service, state, auditCalls } = setup();
  const created = await service.create(createPayload);
  await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });

  const result = await service.confirm({
    sourceKind: 'real',
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    requestId: '22222222-2222-4222-8222-222222222222',
  });
  assert.deepEqual(result, { batchId: created.batchId, status: 'committed', committedRowCount: 1, duplicateRowCount: 0, replayed: false });
  assert.equal(state.batches.get(created.batchId).status, 'committed');
  assert.equal(state.postings.length, 1);
  assert.deepEqual(state.postings[0], {
    dataSourceId: '17', importBatchId: '1', title: 'Platform Engineer', companyName: null, canonicalRoleId: null, careerLevel: 'unspecified',
    geographyScope: 'vn_onsite_hybrid', locationLabel: null, descriptionSummary: null,
    sourceUrl: 'https://jobs.example.test/1', collectedAt: '2026-12-20 00:00:00.000',
    sourcePublishedAt: null, freshnessStatus: 'unknown',
    dedupFingerprint: state.rows.get('1')[0].urlFingerprint,
    sourceUrlFingerprint: state.rows.get('1')[0].urlFingerprint,
  });
  assert.equal(state.rows.get('1')[0].raw[0], 'Platform Engineer');
  assert.equal(state.rows.get('1')[0].validationStatus, 'committed');
  assert.equal(auditCalls.length, 1);
  assert.equal(auditCalls[0].actionCode, 'MARKET_IMPORT_BATCH_COMMITTED');

  const replay = await service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey });
  assert.deepEqual(replay, { batchId: created.batchId, status: 'committed', replayed: true });
  assert.equal(state.postings.length, 1);
  assert.equal(auditCalls.length, 1);
});

test('a role the taxonomy does not have is reported in Preview and imported without a role', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  const importWithRole = {
    headers: ['title', 'external_ref', 'role'],
    rows: [['Platform Engineer', 'https://jobs.example.test/1', 'Head Gardener']],
    rowCount: 1,
    byteLength: 128,
    fileSha256: 'c'.repeat(64),
    fields: { mapping: JSON.stringify({ title: 'title', external_ref: 'external_ref', role: 'role' }) },
  };
  const preview = await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: importWithRole });
  assert.equal(preview.counts.newEligible, 1);
  assert.deepEqual(preview.previewRows[0].errors, []);
  assert.deepEqual(preview.previewRows[0].warnings.map(({ code, field, values }) => ({ code, field, values })), [
    { code: 'ROLE_NOT_RECOGNIZED', field: 'role', values: ['Head Gardener'] },
  ]);
  const confirmed = await service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey });
  assert.equal(confirmed.committedRowCount, 1);
  assert.equal(confirmed.reportCreated, undefined, 'without a recognised skill there is nothing to chart');
  assert.equal(state.postings[0].canonicalRoleId, null);
  assert.deepEqual([state.skillLinks, state.reports], [[], []]);
});

test('roles and skills the taxonomy has are linked at Confirm and summarised in a report', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  const step = { authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey };
  const preview = await service.preview({
    ...step,
    csvImport: {
      headers: ['title', 'external_ref', 'role', 'skills_raw', 'collected_at'],
      rows: [
        ['One', 'https://jobs.example.test/1', 'backend engineer', 'ReactJS; react, C | Cobol', '2026-12-20'],
        ['Two', 'https://jobs.example.test/2', 'SRE', 'C++, SQL', '2026-12-22'],
        ['Three', 'https://jobs.example.test/3', '', 'React', '2026-12-21'],
      ],
      rowCount: 3, byteLength: 256, fileSha256: 'd'.repeat(64),
      fields: { mapping: JSON.stringify({ title: 'title', external_ref: 'external_ref', role: 'role', skills_raw: 'skills_raw', collected_at: 'collected_at' }) },
    },
  });
  assert.deepEqual(preview.previewRows.map((row) => row.taxonomy.role?.name ?? null), ['Backend Engineer', 'DevOps / Cloud Engineer', null]);
  assert.deepEqual(preview.previewRows.map((row) => row.taxonomy.skills.map((skill) => skill.name)), [['React', 'C'], ['C++', 'SQL'], ['React']]);
  assert.deepEqual(preview.previewRows[0].warnings[0].values, ['Cobol'], 'an unknown skill is named, not dropped in silence');

  const confirmed = await service.confirm({ ...step, sourceKind: 'real' });
  assert.equal(confirmed.reportCreated, true);
  assert.deepEqual(state.postings.map((posting) => posting.canonicalRoleId), ['3', '4', null]);
  assert.deepEqual(state.skillLinks.map((link) => link.skillIds), [['11', '12'], ['13', '14'], ['11']]);
  const [report] = state.reports;
  assert.deepEqual([report.periodStart, report.periodEnd, report.sampleSize, report.freshnessUnknownCount], ['2026-12-20', '2026-12-22', 3, 3]);
  assert.deepEqual(report.snapshot.topMetrics[0], { label: 'React', count: 2, ratioPct: '66.7' });
  assert.deepEqual(report.snapshot.trackCounts, { software_engineering: 1, cloud_infrastructure: 1 });
  assert.equal(report.snapshot.dataMode, 'real');
});

test('a skill retired between Preview and Confirm stops the import with nothing written', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  const step = { authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey };
  await service.preview({
    ...step,
    csvImport: {
      headers: ['title', 'external_ref', 'skills_raw'], rows: [['One', 'https://jobs.example.test/1', 'SQL']],
      rowCount: 1, byteLength: 64, fileSha256: 'e'.repeat(64),
      fields: { mapping: JSON.stringify({ title: 'title', external_ref: 'external_ref', skills_raw: 'skills_raw' }) },
    },
  });
  state.taxonomy.skillTerms = state.taxonomy.skillTerms.filter((skill) => skill.id !== '14');
  await assert.rejects(service.confirm({ ...step, sourceKind: 'real' }), (error) => error.statusCode === 409 && error.code === 'IMPORT_TAXONOMY_CHANGED');
  assert.deepEqual([state.postings.length, state.skillLinks.length, state.batches.get(created.batchId).status], [0, 0, 'validated']);
});

test('Confirm rechecks source-scoped duplicates after Preview and refuses invalid or unauthorized attempts', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  await assert.rejects(
    service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error.statusCode === 409 && error.code === 'BATCH_NOT_CONFIRMABLE',
  );
  await service.preview({ authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });
  state.existingPostings.push({ dataSourceId: '17', sourceUrl: 'https://jobs.example.test/1' });

  const result = await service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey });
  assert.deepEqual(result, { batchId: created.batchId, status: 'committed', committedRowCount: 0, duplicateRowCount: 1, replayed: false });
  assert.equal(state.postings.length, 0);
  assert.equal(state.rows.get(created.batchId)[0].validationStatus, 'duplicate_skipped');
  await assert.rejects(
    service.confirm({ sourceKind: 'real', authContext: { userId: '8' }, batchId: created.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
});

test('Confirm projection and audit failures roll back postings, row state, and batch state', async () => {
  const postingFailure = new Error('posting insert failed');
  const failedProjection = setup({ postingFailure });
  const first = await failedProjection.service.create(createPayload);
  await failedProjection.service.preview({ authContext: createPayload.authContext, batchId: first.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });
  await assert.rejects(
    failedProjection.service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: first.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error === postingFailure,
  );
  assert.equal(failedProjection.state.postings.length, 0);
  assert.equal(failedProjection.state.batches.get(first.batchId).status, 'validated');

  let auditFailure = new Error('audit unavailable');
  const failedAudit = setup({ auditFailure: () => auditFailure });
  const second = await failedAudit.service.create(createPayload);
  await failedAudit.service.preview({ authContext: createPayload.authContext, batchId: second.batchId, idempotencyKey: createPayload.idempotencyKey, csvImport: csvImport() });
  await assert.rejects(
    failedAudit.service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: second.batchId, idempotencyKey: createPayload.idempotencyKey }),
    (error) => error === auditFailure,
  );
  assert.equal(failedAudit.state.postings.length, 0);
  assert.equal(failedAudit.state.batches.get(second.batchId).status, 'validated');
  assert.equal(failedAudit.state.rows.get(second.batchId)[0].validationStatus, 'valid');
  auditFailure = null;
  const retried = await failedAudit.service.confirm({ sourceKind: 'real', authContext: createPayload.authContext, batchId: second.batchId, idempotencyKey: createPayload.idempotencyKey });
  assert.deepEqual(retried, { batchId: second.batchId, status: 'committed', committedRowCount: 1, duplicateRowCount: 0, replayed: false });
  assert.equal(failedAudit.state.postings.length, 1);
});

test('repository rechecks live admin in transaction and stages only import_rows plus the locked batch', async () => {
  const statements = [];
  const tx = {
    async execute(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM users AS u')) return [[{ id: '7' }]];
      if (sql.includes('FROM data_sources')) return [[{ id: '17', status: 'verified_active' }]];
      if (sql.includes('FROM import_batches WHERE idempotency_key')) return [[{
        id: '42', data_source_id: '17', uploaded_by_user_id: '7', idempotency_key: 'key',
        original_filename: 'jobs.csv', file_size_bytes: 0, row_count: 0, valid_row_count: 0,
        error_row_count: 0, status: 'created', payload_fingerprint: null, payload_fingerprint_version: null,
      }]];
      if (sql.includes('LAST_INSERT_ID')) return [[{ id: '42' }]];
      if (sql.includes('UPDATE import_batches')) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  const repository = createMarketImportBatchRepository({
    dbGateway: { async withTransaction(callback) { return callback(tx); } },
  });

  await repository.withPlatformAdmin('7', async (connection, actorUserId) => {
    assert.equal(connection, tx);
    assert.equal(actorUserId, '7');
    assert.equal((await repository.findSource(connection, '17', { forUpdate: true })).status, 'verified_active');
    await repository.insertCreated(connection, {
      sourceId: '17', actorUserId, idempotencyKey: 'key', originalFilename: 'jobs.csv',
    });
    const batch = await repository.findByIdempotencyKey(connection, 'key', { forUpdate: true });
    assert.equal(batch.status, 'created');
    await repository.stageMappedRows(connection, '42', {
      fileSizeBytes: 32,
      rowCount: 1,
      columnMapping: { mapping: { title: 'title' }, duplicatePolicy: 'create_only' },
      payloadFingerprint: 'a'.repeat(64),
      fingerprintVersion: 1,
      rows: [{ title: 'Platform Engineer' }],
    });
    const cancelled = await repository.cancelBatch(connection, '42', 'validated');
    assert.deepEqual(cancelled, { batchId: '42', status: 'cancelled' });
  });

  assert.ok(statements.some(({ sql }) => sql.includes("prg.role_code = 'platform_admin'") && sql.includes('FOR UPDATE')));
  assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO import_batches') && sql.includes("'created'")));
  assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO import_rows') && sql.includes('validation_status')));
  const stageUpdate = statements.find(({ sql }) => sql.includes('payload_fingerprint_version') && sql.includes("status = 'validated'"));
  assert.ok(stageUpdate);
  assert.deepEqual(JSON.parse(stageUpdate.params[4]), {
    mapping: { title: 'title' },
    duplicatePolicy: 'create_only',
  });
  assert.equal(statements.some(({ sql }) => /INSERT\s+INTO\s+(job_postings|job_posting_skills)/i.test(sql)), false);
  assert.ok(statements.some(({ sql, params }) => sql.includes("SET status = 'cancelled'")
    && sql.includes('WHERE id = ? AND status = ?') && params[1] === 'validated'));
});

test('repository bulk projection and final ledger transition stay transaction-bound and conditional', async () => {
  const statements = [];
  const tx = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('UPDATE import_rows')) return [{ affectedRows: params.length - 1 }];
      if (sql.includes('UPDATE import_batches')) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  const repository = createMarketImportBatchRepository({ dbGateway: { async withTransaction(callback) { return callback(tx); } } });
  await repository.insertPostings(tx, [{
    dataSourceId: '17', importBatchId: '42', title: 'Platform Engineer', companyName: null, careerLevel: 'unspecified',
    geographyScope: 'vn_onsite_hybrid', locationLabel: null, descriptionSummary: null,
    sourceUrl: 'https://jobs.example.test/1', collectedAt: null, sourcePublishedAt: null,
    freshnessStatus: 'unknown', dedupFingerprint: 'a'.repeat(64),
  }]);
  const result = await repository.commitBatch(tx, '42', { committedRowNumbers: [1], duplicateRowNumbers: [2] });

  const insert = statements.find(({ sql }) => sql.includes('INSERT INTO job_postings'));
  assert.ok(insert);
  assert.equal((insert.sql.match(/\?/gu) ?? []).length, insert.params.length);
  assert.ok(insert.sql.includes('(?, ?, NULL, ?, ?,'));
  assert.equal(insert.params[3], null, 'no role unless Preview recognised one');
  assert.equal(statements.some(({ sql }) => /job_posting_skills/i.test(sql)), false);
  assert.ok(insert.sql.includes('COALESCE(?, UTC_TIMESTAMP(3))'));
  assert.match(insert.sql, /source_url,\s+collected_at, source_published_at, freshness_status/u);
  assert.deepEqual(result, { committedRowCount: 1, duplicateRowCount: 1 });
  assert.ok(statements.some(({ sql }) => sql.includes("validation_status = 'committed'")));
  assert.ok(statements.some(({ sql }) => sql.includes("validation_status = 'duplicate_skipped'")));
  assert.ok(statements.some(({ sql }) => sql.includes("status = 'committed'")
    && sql.includes("status = 'validated' AND payload_fingerprint IS NOT NULL AND payload_fingerprint_version = 1")));
});

test('repository rejects short insertPostings affectedRows and exposes live DB validation_status in findStagedRows', async () => {
  const shortInsertRepo = createMarketImportBatchRepository({
    dbGateway: { async withTransaction(callback) { return callback({}); } },
  });
  await assert.rejects(
    shortInsertRepo.insertPostings(
      { async execute() { return [{ affectedRows: 0 }]; } },
      [{
        dataSourceId: '17', importBatchId: '42', title: 'Platform Engineer', companyName: null, careerLevel: 'unspecified',
        geographyScope: 'vn_onsite_hybrid', locationLabel: null, descriptionSummary: null,
        sourceUrl: 'https://jobs.example.test/1', collectedAt: null, sourcePublishedAt: null,
        freshnessStatus: 'unknown', dedupFingerprint: 'a'.repeat(64),
      }],
    ),
    (error) => error.statusCode === 500 && error.code === 'INTERNAL_ERROR',
  );

  const liveRowRepo = createMarketImportBatchRepository({
    dbGateway: { async withTransaction(callback) { return callback({}); } },
  });
  const staged = await liveRowRepo.findStagedRows(
    {
      async execute() {
        return [[{
          row_number: 1,
          raw_row_json: JSON.stringify({ status: 'new_eligible', validationStatus: 'valid', errors: [] }),
          validation_status: 'committed',
          error_code: null,
          error_message: null,
        }]];
      },
    },
    '42',
  );
  assert.equal(staged.length, 1);
  assert.equal(staged[0].status, 'new_eligible');
  assert.equal(staged[0].validationStatus, 'committed');
});

test('Confirm converts valid UTC offsets with known freshness and rejects staged rollover timestamps', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: {
      headers: ['title', 'collected_at', 'source_published_at', 'external_ref'],
      rows: [['Backend Engineer', '2026-12-20T15:00:00+07:00', '2026-12-19', 'https://jobs.example.test/offset-1']],
      rowCount: 1,
      byteLength: 160,
      fileSha256: 'd'.repeat(64),
      fields: {
        mapping: JSON.stringify({
          title: 'title',
          collected_at: 'collected_at',
          source_published_at: 'source_published_at',
          external_ref: 'external_ref',
        }),
      },
    },
  });
  const result = await service.confirm({
    sourceKind: 'real',
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
  });
  assert.equal(result.status, 'committed');
  assert.equal(state.postings[0].collectedAt, '2026-12-20 08:00:00.000');
  assert.equal(state.postings[0].sourcePublishedAt, '2026-12-19 00:00:00.000');
  assert.equal(state.postings[0].freshnessStatus, 'known');

  const rolled = setup();
  const second = await rolled.service.create(createPayload);
  await rolled.service.preview({
    authContext: createPayload.authContext,
    batchId: second.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport({ fileSha256: 'e'.repeat(64) }),
  });
  rolled.state.rows.get(second.batchId)[0].mapped = {
    ...rolled.state.rows.get(second.batchId)[0].mapped,
    source_published_at: '2026-02-30',
  };
  await assert.rejects(
    rolled.service.confirm({
      sourceKind: 'real',
      authContext: createPayload.authContext,
      batchId: second.batchId,
      idempotencyKey: createPayload.idempotencyKey,
    }),
    (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR'
      && error.details?.[0]?.field === 'source_published_at'
      && error.details?.[0]?.issue === 'INVALID_TIMESTAMP',
  );
  assert.equal(rolled.state.postings.length, 0);
  assert.equal(rolled.state.batches.get(second.batchId).status, 'validated');
});

test('Confirm preserves non-null careerLevel, location, description, raw row, and leaves unmapped canonical fields NULL', async () => {
  const { service, state } = setup();
  const created = await service.create(createPayload);
  await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: {
      headers: ['title', 'level', 'location', 'description', 'collected_at', 'external_ref'],
      rows: [['Backend Engineer', 'senior', 'Hanoi', 'Build APIs', '2026-12-20', 'https://jobs.example.test/full-1?utm_source=x']],
      rowCount: 1,
      byteLength: 180,
      fileSha256: '1'.repeat(64),
      fields: {
        mapping: JSON.stringify({
          title: 'title',
          level: 'level',
          location: 'location',
          description: 'description',
          collected_at: 'collected_at',
          external_ref: 'external_ref',
        }),
      },
    },
  });
  const result = await service.confirm({
    sourceKind: 'real',
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
  });
  assert.equal(result.status, 'committed');
  assert.equal(state.postings.length, 1);
  assert.deepEqual(state.postings[0], {
    dataSourceId: '17',
    importBatchId: '1',
    title: 'Backend Engineer', companyName: null,
    canonicalRoleId: null,
    careerLevel: 'senior',
    geographyScope: 'vn_onsite_hybrid',
    locationLabel: 'Hanoi',
    descriptionSummary: 'Build APIs',
    sourceUrl: 'https://jobs.example.test/full-1',
    collectedAt: '2026-12-20 00:00:00.000',
    sourcePublishedAt: null,
    freshnessStatus: 'unknown',
    dedupFingerprint: state.rows.get('1')[0].urlFingerprint,
    sourceUrlFingerprint: state.rows.get('1')[0].urlFingerprint,
  });
  assert.deepEqual(state.rows.get('1')[0].raw, [
    'Backend Engineer', 'senior', 'Hanoi', 'Build APIs', '2026-12-20', 'https://jobs.example.test/full-1?utm_source=x',
  ]);
});

test('cancelling a created or validated batch creates zero postings', async () => {
  const createdOnly = setup();
  const batchA = await createdOnly.service.create(createPayload);
  const cancelledA = await createdOnly.service.cancel({
    authContext: createPayload.authContext,
    batchId: batchA.batchId,
    idempotencyKey: createPayload.idempotencyKey,
  });
  assert.equal(cancelledA.status, 'cancelled');
  assert.equal(createdOnly.state.postings.length, 0);

  const staged = setup();
  const batchB = await staged.service.create(createPayload);
  await staged.service.preview({
    authContext: createPayload.authContext,
    batchId: batchB.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport({ fileSha256: '2'.repeat(64) }),
  });
  const cancelledB = await staged.service.cancel({
    authContext: createPayload.authContext,
    batchId: batchB.batchId,
    idempotencyKey: createPayload.idempotencyKey,
  });
  assert.equal(cancelledB.status, 'cancelled');
  assert.equal(staged.state.postings.length, 0);
});

test('invalid preview rows, all-invalid confirm, and field-constraint confirm errors write zero postings', async () => {
  const allInvalid = setup();
  const batch1 = await allInvalid.service.create(createPayload);
  const preview1 = await allInvalid.service.preview({
    authContext: createPayload.authContext,
    batchId: batch1.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport({
      rows: [['', '2026-02-30', 'not-a-url']],
      fileSha256: '3'.repeat(64),
    }),
  });
  assert.equal(preview1.counts.invalid, 1);
  assert.equal(allInvalid.state.postings.length, 0);
  await assert.rejects(
    allInvalid.service.confirm({
      sourceKind: 'real',
      authContext: createPayload.authContext,
      batchId: batch1.batchId,
      idempotencyKey: createPayload.idempotencyKey,
    }),
    (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
  );
  assert.equal(allInvalid.state.postings.length, 0);
  assert.equal(allInvalid.state.batches.get(batch1.batchId).status, 'validated');

  const badFields = setup();
  const batch2 = await badFields.service.create(createPayload);
  const badFieldsPreview = await badFields.service.preview({
    authContext: createPayload.authContext,
    batchId: batch2.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: {
      headers: ['title', 'level', 'location', 'description', 'external_ref'],
      rows: [['Engineer', 'principal', 'L'.repeat(121), 'D'.repeat(2001), 'https://jobs.example.test/bad-fields']],
      rowCount: 1,
      byteLength: 2200,
      fileSha256: '4'.repeat(64),
      fields: {
        mapping: JSON.stringify({
          title: 'title', level: 'level', location: 'location', description: 'description', external_ref: 'external_ref',
        }),
      },
    },
  });
  assert.equal(badFieldsPreview.counts.newEligible, 0);
  assert.equal(badFieldsPreview.counts.invalid, 1);
  assert.ok(badFieldsPreview.previewRows[0].errors.some((d) => d.field === 'level' && d.issue === 'INVALID_CAREER_LEVEL'));
  assert.ok(badFieldsPreview.previewRows[0].errors.some((d) => d.field === 'location' && d.issue === 'FIELD_TOO_LONG'));
  assert.ok(badFieldsPreview.previewRows[0].errors.some((d) => d.field === 'description' && d.issue === 'FIELD_TOO_LONG'));
  await assert.rejects(
    badFields.service.confirm({
      sourceKind: 'real',
      authContext: createPayload.authContext,
      batchId: batch2.batchId,
      idempotencyKey: createPayload.idempotencyKey,
    }),
    (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
  );
  assert.equal(badFields.state.postings.length, 0);
  assert.equal(badFields.state.batches.get(batch2.batchId).status, 'validated');
});

test('mixed batch commits only new_eligible rows and preserves duplicate/invalid row statuses', async () => {
  const { service, state, auditCalls } = setup({
    existingPostings: [{
      dataSourceId: '17',
      sourceUrl: 'https://jobs.example.test/existing',
      title: 'Existing role',
      locationLabel: 'Hanoi',
      descriptionSummary: null,
    }],
  });
  const created = await service.create(createPayload);
  const preview = await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport({
      rows: [
        ['New Role', '2026-12-20', 'https://jobs.example.test/new-1'],
        ['New Role', '2026-12-20', 'https://jobs.example.test/new-1'],
        ['Existing role', '2026-12-20', 'https://jobs.example.test/existing'],
        ['Bad Date', '2026-02-30', 'https://jobs.example.test/bad-1'],
      ],
      fileSha256: '5'.repeat(64),
    }),
  });
  assert.deepEqual(preview.counts, {
    newEligible: 1,
    duplicateExisting: 1,
    duplicateInFile: 1,
    duplicateConflict: 0,
    invalid: 1,
  });

  const result = await service.confirm({
    sourceKind: 'real',
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
  });
  assert.deepEqual(result, { batchId: created.batchId, status: 'committed', committedRowCount: 1, duplicateRowCount: 0, replayed: false });
  assert.equal(state.postings.length, 1);
  assert.equal(state.postings[0].sourceUrl, 'https://jobs.example.test/new-1');
  assert.deepEqual(
    state.rows.get(created.batchId).map((r) => r.validationStatus),
    ['committed', 'duplicate_skipped', 'duplicate_skipped', 'invalid'],
  );
  assert.deepEqual(auditCalls[0].metadata, {
    sourceId: '17',
    committedRowCount: 1,
    duplicateRowCount: 0,
  });
});

test('a second active Platform Admin receives 404 on another admin batch without mutating postings', async () => {
  const { service, state } = setup({ adminIds: ['7', '8'] });
  const created = await service.create(createPayload);
  await service.preview({
    authContext: createPayload.authContext,
    batchId: created.batchId,
    idempotencyKey: createPayload.idempotencyKey,
    csvImport: csvImport({ fileSha256: '6'.repeat(64) }),
  });

  await assert.rejects(
    service.preview({
      authContext: { userId: '8' },
      batchId: created.batchId,
      idempotencyKey: createPayload.idempotencyKey,
      csvImport: csvImport({ fileSha256: '6'.repeat(64) }),
    }),
    (error) => error.statusCode === 404 && error.code === 'RESOURCE_NOT_FOUND',
  );
  await assert.rejects(
    service.confirm({
      sourceKind: 'real',
      authContext: { userId: '8' },
      batchId: created.batchId,
      idempotencyKey: createPayload.idempotencyKey,
    }),
    (error) => error.statusCode === 404 && error.code === 'RESOURCE_NOT_FOUND',
  );
  await assert.rejects(
    service.cancel({
      authContext: { userId: '8' },
      batchId: created.batchId,
      idempotencyKey: createPayload.idempotencyKey,
    }),
    (error) => error.statusCode === 404 && error.code === 'RESOURCE_NOT_FOUND',
  );
  assert.equal(state.batches.get(created.batchId).status, 'validated');
  assert.equal(state.postings.length, 0);
});

test('preview flags overlong skills and invalid level identically to confirm, and confirm locks existing URL lookup', async () => {
  const { service, repository } = setup();
  let lockOptionSeen = null;
  const origFind = repository.findExistingPostingsBySourceUrls;
  repository.findExistingPostingsBySourceUrls = async (tx, sourceId, urls, opts) => {
    lockOptionSeen = opts;
    return origFind(tx, sourceId, urls, opts);
  };
  const key = 'audit005-idempotency-key-0001';
  const created = await service.create({
    authContext: { userId: '7' },
    payload: { sourceId: '17', originalFilename: 'roles.csv' },
    idempotencyKey: key,
  });
  const preview = await service.preview({
    authContext: { userId: '7' },
    batchId: created.batchId,
    idempotencyKey: key,
    csvImport: {
      headers: ['title', 'external_ref', 'skills_raw', 'level'],
      rows: [
        ['Valid Engineer', 'https://example.test/jobs/valid-1', '', 'junior'],
        ['Too Many Skills', 'https://example.test/jobs/role-2', 'x'.repeat(2001), 'mid'],
        ['Bad Level', 'https://example.test/jobs/level-3', '', 'principal'],
      ],
      rowCount: 3,
      byteLength: 180,
      fileSha256: 'a'.repeat(64),
      fields: { mapping: JSON.stringify({ title: 'title', external_ref: 'external_ref', skills_raw: 'skills_raw', level: 'level' }) },
    },
  });
  assert.equal(preview.counts.newEligible, 1);
  assert.equal(preview.counts.invalid, 2);
  assert.equal(preview.previewRows[0].status, 'new_eligible');
  assert.equal(preview.previewRows[1].status, 'invalid');
  assert.equal(preview.previewRows[1].errors[0].code, 'FIELD_TOO_LONG');
  assert.equal(preview.previewRows[2].status, 'invalid');
  assert.equal(preview.previewRows[2].errors[0].code, 'INVALID_CAREER_LEVEL');

  const confirmed = await service.confirm({
    sourceKind: 'real',
    authContext: { userId: '7' },
    batchId: created.batchId,
    idempotencyKey: key,
    requestId: '33333333-3333-4333-8333-333333333333',
  });
  assert.equal(confirmed.status, 'committed');
  assert.deepEqual(lockOptionSeen, { forUpdate: true });
});
