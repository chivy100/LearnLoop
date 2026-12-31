import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import test, { after } from 'node:test';
import { createDbGateway } from '../../src/db/gateway.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createMarketImportBatchRepository } from '../../src/modules/market/import-batch.repository.js';
import { createMarketImportBatchService } from '../../src/modules/market/import-batch.service.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import {
  MAX_DEADLOCK_RETRIES,
  runTransactionWithDeadlockRetry,
} from '../../src/modules/trust-governance/authz-tx.js';

const tlsFixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'learnloop-import-retry-'));
const tlsFixtureCaPath = path.join(tlsFixtureDirectory, 'test-ca.pem');
fs.writeFileSync(tlsFixtureCaPath, tls.rootCertificates[1], 'utf8');
after(() => fs.rmSync(tlsFixtureDirectory, { recursive: true, force: true }));

const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const AUTH_CONTEXT = Object.freeze({ userId: '7' });
const CREATE_INPUT = Object.freeze({
  authContext: AUTH_CONTEXT,
  payload: { sourceId: '17', originalFilename: 'jobs.csv' },
  idempotencyKey: 'retry-batch-key-1',
});

function mysqlError(errno, message = `synthetic mysql error ${errno}`) {
  return Object.assign(new Error(message), { errno, code: errno === 1213 ? 'ER_LOCK_DEADLOCK' : errno === 1205 ? 'ER_LOCK_WAIT_TIMEOUT' : 'ER_TEST' });
}

function makeCsvImport({ mapping = { title: 'title', collected_at: 'collected_at', external_ref: 'external_ref' }, rows = [['Platform Engineer', '2026-12-20', 'https://jobs.example.test/1']], fileSha256 = 'a'.repeat(64) } = {}) {
  return {
    headers: ['title', 'collected_at', 'external_ref'],
    rows,
    rowCount: rows.length,
    byteLength: 128,
    fileSha256,
    fields: mapping ? { mapping: JSON.stringify(mapping) } : {},
  };
}

/**
 * In-memory MySQL-like harness wired through the REAL DbGateway, repository, service, and AuditWriter.
 * Every pool.getConnection() returns a distinct connection object; beginTransaction() snapshots DB state
 * and rollback() restores it so rolled-back writes genuinely disappear before a retry attempt executes.
 */
function createImportHarness({
  adminActive = true,
  sourceStatus = 'verified_active',
  faultHook = null,
  rollbackErrorHook = null,
  logger = null,
} = {}) {
  const db = {
    source: { id: '17', status: sourceStatus, source_kind: 'real', geography_default: 'vn_onsite_hybrid' },
    batches: [],
    importRows: [],
    postings: [],
    auditLogs: [],
    nextBatchId: 1,
    nextPostingId: 1,
  };
  const externalAuth = { adminActive };
  const connections = [];
  const warnings = [];
  const activeLogger = logger ?? {
    warn(message, meta) {
      warnings.push({ message, meta });
    },
    error() {},
  };

  let nextConnId = 1;
  const dbGateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_test_app',
      MYSQL_PASSWORD: 'synthetic-test-secret',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_CONNECTION_LIMIT: 5,
      MYSQL_SSL_CA: tlsFixtureCaPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    logger: activeLogger,
    poolFactory() {
      return {
        async getConnection() {
          const connRecord = {
            id: nextConnId++,
            utcInitialized: false,
            begun: 0,
            committed: 0,
            rolledBack: 0,
            released: false,
            destroyed: false,
            queries: [],
          };
          connections.push(connRecord);

          let txSnapshot = null;
          let lastInsertId = 0;

          return {
            async beginTransaction() {
              connRecord.begun += 1;
              txSnapshot = structuredClone(db);
            },
            async commit() {
              connRecord.committed += 1;
              txSnapshot = null;
            },
            async rollback() {
              connRecord.rolledBack += 1;
              if (txSnapshot) {
                Object.assign(db, txSnapshot);
                txSnapshot = null;
              }
              const rbErr = rollbackErrorHook?.(connRecord);
              if (rbErr) throw rbErr;
            },
            release() {
              connRecord.released = true;
            },
            destroy() {
              connRecord.destroyed = true;
            },
            async query() {
              return [[], []];
            },
            async execute(sql, params = []) {
              const normalized = sql.replace(/\s+/g, ' ').trim();
              connRecord.queries.push({ sql: normalized, params });

              if (normalized === "SET SESSION time_zone = '+00:00'") {
                connRecord.utcInitialized = true;
                return [[], []];
              }

              const injected = faultHook?.({ conn: connRecord, sql: normalized, params, db, externalAuth });
              if (injected) throw injected;

              if (normalized.includes('FROM users AS u JOIN platform_role_grants AS prg')) {
                const ok = externalAuth.adminActive && String(params[0]) === '7';
                return [ok ? [{ id: '7' }] : [], []];
              }
              if (normalized.includes('FROM data_sources WHERE id = ?')) {
                return [String(params[0]) === db.source.id ? [{ ...db.source }] : [], []];
              }
              if (normalized.includes('FROM import_batches WHERE idempotency_key = ?')) {
                const found = db.batches.find((b) => b.idempotency_key === params[0]);
                return [found ? [{ ...found }] : [], []];
              }
              if (normalized.includes('FROM import_batches WHERE id = ?')) {
                const found = db.batches.find((b) => b.id === String(params[0]));
                return [found ? [{ ...found }] : [], []];
              }
              if (normalized.startsWith('INSERT INTO import_batches')) {
                if (db.batches.some((b) => b.idempotency_key === params[2])) {
                  throw Object.assign(new Error('dup key'), { errno: 1062, code: 'ER_DUP_ENTRY' });
                }
                const id = String(db.nextBatchId++);
                lastInsertId = id;
                db.batches.push({
                  id,
                  data_source_id: String(params[0]),
                  uploaded_by_user_id: String(params[1]),
                  idempotency_key: params[2],
                  original_filename: params[3],
                  file_size_bytes: 0,
                  row_count: 0,
                  valid_row_count: 0,
                  error_row_count: 0,
                  status: 'created',
                  column_mapping_json: null,
                  payload_fingerprint: null,
                  payload_fingerprint_version: null,
                });
                return [{ affectedRows: 1 }, []];
              }
              if (normalized.startsWith('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id')) {
                return [[{ id: String(lastInsertId) }], []];
              }
              if (normalized.startsWith('INSERT INTO import_rows')) {
                const colCount = 6;
                const rowCount = params.length / colCount;
                for (let i = 0; i < rowCount; i += 1) {
                  const base = i * colCount;
                  db.importRows.push({
                    import_batch_id: String(params[base]),
                    row_number: Number(params[base + 1]),
                    raw_row_json: params[base + 2],
                    validation_status: params[base + 3],
                    error_code: params[base + 4],
                    error_message: params[base + 5],
                  });
                }
                return [{ affectedRows: rowCount }, []];
              }
              if (normalized.startsWith('UPDATE import_batches SET file_size_bytes = ?')) {
                const batch = db.batches.find((b) => b.id === String(params[7])
                  && b.status === 'created' && b.payload_fingerprint === null);
                if (!batch) return [{ affectedRows: 0 }, []];
                batch.file_size_bytes = Number(params[0]);
                batch.row_count = Number(params[1]);
                batch.valid_row_count = Number(params[2]);
                batch.error_row_count = Number(params[3]);
                batch.column_mapping_json = params[4];
                batch.payload_fingerprint = params[5];
                batch.payload_fingerprint_version = Number(params[6]);
                batch.status = 'validated';
                return [{ affectedRows: 1 }, []];
              }
              if (normalized.startsWith("UPDATE import_batches SET status = 'cancelled'")) {
                const batch = db.batches.find((b) => b.id === String(params[0]) && b.status === params[1]);
                if (!batch) return [{ affectedRows: 0 }, []];
                batch.status = 'cancelled';
                return [{ affectedRows: 1 }, []];
              }
              if (normalized.startsWith("UPDATE import_batches SET status = 'committed'")) {
                const batch = db.batches.find((b) => b.id === String(params[0])
                  && b.status === 'validated' && b.payload_fingerprint !== null && b.payload_fingerprint_version === 1);
                if (!batch) return [{ affectedRows: 0 }, []];
                batch.status = 'committed';
                return [{ affectedRows: 1 }, []];
              }
              if (normalized.startsWith("UPDATE import_rows SET validation_status = 'duplicate_skipped'")) {
                const batchId = String(params[0]);
                const rowNums = new Set(params.slice(1).map(Number));
                let affected = 0;
                for (const row of db.importRows) {
                  if (row.import_batch_id === batchId && row.validation_status === 'valid' && rowNums.has(row.row_number)) {
                    row.validation_status = 'duplicate_skipped';
                    row.error_code = 'DUPLICATE_EXISTING';
                    row.error_message = 'Source URL was imported before confirmation';
                    affected += 1;
                  }
                }
                return [{ affectedRows: affected }, []];
              }
              if (normalized.startsWith("UPDATE import_rows SET validation_status = 'committed'")) {
                const batchId = String(params[0]);
                const rowNums = new Set(params.slice(1).map(Number));
                let affected = 0;
                for (const row of db.importRows) {
                  if (row.import_batch_id === batchId && row.validation_status === 'valid' && rowNums.has(row.row_number)) {
                    row.validation_status = 'committed';
                    row.error_code = null;
                    row.error_message = null;
                    affected += 1;
                  }
                }
                return [{ affectedRows: affected }, []];
              }
              if (normalized.startsWith('SELECT source_url, title, company_name, location_label, description_summary FROM job_postings')) {
                const sourceId = String(params[0]);
                const urlSet = new Set(params.slice(1));
                const matches = db.postings.filter((p) => p.data_source_id === sourceId && urlSet.has(p.source_url));
                return [matches.map((p) => ({
                  source_url: p.source_url,
                  title: p.title,
                  company_name: p.company_name,
                  location_label: p.location_label,
                  description_summary: p.description_summary,
                })), []];
              }
              if (normalized.startsWith('INSERT INTO job_postings')) {
                const colCount = 16;
                const rowCount = params.length / colCount;
                for (let i = 0; i < rowCount; i += 1) {
                  const base = i * colCount;
                  db.postings.push({
                    id: String(db.nextPostingId++),
                    data_source_id: String(params[base]),
                    import_batch_id: String(params[base + 1]),
                    title: params[base + 2],
                    company_name: params[base + 3],
                    career_level: params[base + 5],
                    geography_scope: params[base + 6],
                    location_label: params[base + 7],
                    description_summary: params[base + 8],
                    source_url: params[base + 9],
                    collected_at: params[base + 10] ?? '2026-12-21 00:00:00.000',
                    source_published_at: params[base + 11],
                    freshness_status: params[base + 12],
                    dedup_fingerprint: params[base + 13],
                    fingerprint_version: params[base + 14],
                  });
                }
                return [{ affectedRows: rowCount }, []];
              }
              if (normalized.includes('FROM import_rows WHERE import_batch_id = ?')) {
                const rows = db.importRows
                  .filter((r) => r.import_batch_id === String(params[0]))
                  .sort((a, b) => a.row_number - b.row_number);
                return [rows.map((r) => ({ ...r })), []];
              }
              if (normalized.startsWith('INSERT INTO audit_logs')) {
                db.auditLogs.push({
                  request_id: params[0],
                  actor_user_id: params[1],
                  organization_id: params[2],
                  action_code: params[3],
                  target_type: params[4],
                  target_ref: params[5],
                  outcome: params[6],
                  reason_text: params[7],
                  metadata_json: params[8],
                });
                return [{ affectedRows: 1 }, []];
              }
              throw new Error(`Unhandled mock SQL in retry test: ${normalized}`);
            },
          };
        },
        async end() {},
      };
    },
  });

  const repository = createMarketImportBatchRepository({ dbGateway, logger: activeLogger });
  const service = createMarketImportBatchService({ repository, auditWriter: createAuditWriter() });
  return { db, externalAuth, dbGateway, repository, service, connections, warnings };
}

test('[1213] confirm retries on a fresh connection after audit-stage deadlock with zero duplicate postings or audits', async () => {
  let injectDeadlock = false;
  let confirmStartConnCount = 0;
  const h = createImportHarness({
    faultHook({ conn, sql }) {
      if (injectDeadlock && conn.id === confirmStartConnCount + 1 && sql.startsWith('INSERT INTO audit_logs')) {
        return mysqlError(1213);
      }
      return null;
    },
  });

  const created = await h.service.create(CREATE_INPUT);
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });

  confirmStartConnCount = h.connections.length;
  injectDeadlock = true;

  const result = await h.service.confirm({
    sourceKind: 'real',
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    requestId: REQUEST_ID,
  });

  assert.deepEqual(result, { batchId: created.batchId, status: 'committed', committedRowCount: 1, duplicateRowCount: 0, replayed: false });
  const confirmConns = h.connections.slice(confirmStartConnCount);
  assert.equal(confirmConns.length, 2);
  assert.notEqual(confirmConns[0].id, confirmConns[1].id);
  for (const conn of confirmConns) {
    assert.equal(conn.utcInitialized, true);
    assert.equal(conn.begun, 1);
    assert.equal(conn.released, true);
    assert.ok(conn.queries.some((q) => q.sql.includes('FROM users AS u JOIN platform_role_grants AS prg') && q.sql.includes('FOR UPDATE')));
    assert.ok(conn.queries.some((q) => q.sql.includes('FROM import_batches WHERE id = ?') && q.sql.includes('FOR UPDATE')));
    assert.ok(conn.queries.some((q) => q.sql.includes('FROM data_sources WHERE id = ?') && q.sql.includes('FOR UPDATE')));
  }
  assert.equal(confirmConns[0].rolledBack, 1);
  assert.equal(confirmConns[0].committed, 0);
  assert.equal(confirmConns[1].rolledBack, 0);
  assert.equal(confirmConns[1].committed, 1);

  assert.equal(h.db.postings.length, 1);
  assert.equal(h.db.auditLogs.length, 1);
  assert.equal(h.db.auditLogs[0].action_code, 'MARKET_IMPORT_BATCH_COMMITTED');
  assert.equal(h.db.batches[0].status, 'committed');
  assert.equal(h.db.importRows[0].validation_status, 'committed');
  assert.equal(h.warnings.length, 1);
  assert.deepEqual(h.warnings[0].meta, { attempt: 1, maxAttempts: 1 + MAX_DEADLOCK_RETRIES });
});

test('[1213] create, preview (unmapped & mapped), and cancel each retry cleanly on a fresh connection', async () => {
  let activeInject = null;
  let startIdx = 0;
  const h = createImportHarness({
    faultHook({ conn, sql }) {
      if (activeInject && conn.id === startIdx + 1 && sql.includes(activeInject)) {
        return mysqlError(1213);
      }
      return null;
    },
  });

  // create()
  startIdx = h.connections.length;
  activeInject = 'INSERT INTO import_batches';
  const created = await h.service.create(CREATE_INPUT);
  assert.deepEqual(created, { batchId: '1', replayed: false, status: 'created' });
  assert.equal(h.connections.slice(startIdx).length, 2);
  assert.equal(h.db.batches.length, 1);

  // preview() unmapped
  startIdx = h.connections.length;
  activeInject = 'FROM data_sources WHERE id = ?';
  const inspected = await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport({ mapping: null }),
  });
  assert.equal(inspected.requiresMapping, true);
  assert.equal(h.connections.slice(startIdx).length, 2);
  assert.equal(h.db.importRows.length, 0);

  // preview() mapped
  startIdx = h.connections.length;
  activeInject = 'UPDATE import_batches SET file_size_bytes = ?';
  const staged = await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });
  assert.equal(staged.status, 'validated');
  assert.equal(h.connections.slice(startIdx).length, 2);
  assert.equal(h.db.importRows.length, 1);
  assert.equal(h.db.postings.length, 0);

  // cancel()
  startIdx = h.connections.length;
  activeInject = 'INSERT INTO audit_logs';
  const cancelled = await h.service.cancel({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    requestId: REQUEST_ID,
  });
  assert.deepEqual(cancelled, { batchId: '1', status: 'cancelled', replayed: false });
  assert.equal(h.connections.slice(startIdx).length, 2);
  assert.equal(h.db.batches[0].status, 'cancelled');
  assert.equal(h.db.postings.length, 0);
  assert.equal(h.db.auditLogs.length, 1);
  assert.equal(h.db.auditLogs[0].action_code, 'MARKET_IMPORT_BATCH_CANCELLED');
});

test('[1213] retry re-evaluates live Platform Admin authorization and aborts 403 after revocation', async () => {
  let inject = false;
  let confirmStart = 0;
  const h = createImportHarness({
    faultHook({ conn, sql, externalAuth }) {
      if (inject && conn.id === confirmStart + 1 && sql.startsWith('INSERT INTO job_postings')) {
        // Simulate revocation committed by another transaction outside this TX snapshot.
        externalAuth.adminActive = false;
        return mysqlError(1213);
      }
      return null;
    },
  });

  const created = await h.service.create(CREATE_INPUT);
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });

  confirmStart = h.connections.length;
  inject = true;
  await assert.rejects(
    () => h.service.confirm({
      sourceKind: 'real',
      authContext: AUTH_CONTEXT,
      batchId: created.batchId,
      idempotencyKey: CREATE_INPUT.idempotencyKey,
      requestId: REQUEST_ID,
    }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  const confirmConns = h.connections.slice(confirmStart);
  assert.equal(confirmConns.length, 2);
  assert.equal(confirmConns[0].rolledBack, 1);
  assert.equal(confirmConns[1].rolledBack, 1);
  assert.equal(h.db.postings.length, 0);
  assert.equal(h.db.auditLogs.length, 0);
  assert.equal(h.db.batches[0].status, 'validated');
});

test('[1213] exhaustion stops after 2 retries (3 attempts) and returns 503 TRANSIENT_DB_DEADLOCK', async () => {
  let inject = false;
  let confirmStart = 0;
  const h = createImportHarness({
    faultHook({ sql }) {
      if (inject && sql.startsWith('INSERT INTO job_postings')) {
        return mysqlError(1213);
      }
      return null;
    },
  });

  const created = await h.service.create(CREATE_INPUT);
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });

  confirmStart = h.connections.length;
  inject = true;
  await assert.rejects(
    () => h.service.confirm({
      sourceKind: 'real',
      authContext: AUTH_CONTEXT,
      batchId: created.batchId,
      idempotencyKey: CREATE_INPUT.idempotencyKey,
      requestId: REQUEST_ID,
    }),
    (error) => error instanceof AppError
      && error.statusCode === 503
      && error.code === 'TRANSIENT_DB_DEADLOCK'
      && error.headers?.['Retry-After'] === '1',
  );
  const confirmConns = h.connections.slice(confirmStart);
  assert.equal(confirmConns.length, 3);
  assert.equal(new Set(confirmConns.map((c) => c.id)).size, 3);
  assert.equal(confirmConns.every((c) => c.rolledBack === 1 && c.committed === 0 && c.released), true);
  assert.equal(h.warnings.length, 2);
  assert.equal(h.db.postings.length, 0);
  assert.equal(h.db.auditLogs.length, 0);
  assert.equal(h.db.batches[0].status, 'validated');
});

test('[1205] lock wait timeout runs exactly 1 attempt without retrying and maps to 503 DB_LOCK_TIMEOUT', async () => {
  let inject = false;
  let confirmStart = 0;
  const h = createImportHarness({
    faultHook({ sql }) {
      if (inject && sql.startsWith('INSERT INTO job_postings')) {
        return mysqlError(1205);
      }
      return null;
    },
  });

  const created = await h.service.create(CREATE_INPUT);
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });

  confirmStart = h.connections.length;
  inject = true;
  await assert.rejects(
    () => h.service.confirm({
      sourceKind: 'real',
      authContext: AUTH_CONTEXT,
      batchId: created.batchId,
      idempotencyKey: CREATE_INPUT.idempotencyKey,
      requestId: REQUEST_ID,
    }),
    (error) => error instanceof AppError && error.statusCode === 503 && error.code === 'DB_LOCK_TIMEOUT',
  );
  const confirmConns = h.connections.slice(confirmStart);
  assert.equal(confirmConns.length, 1);
  assert.equal(confirmConns[0].rolledBack, 1);
  assert.equal(confirmConns[0].committed, 0);
  assert.equal(h.warnings.length, 0);
  assert.equal(h.db.postings.length, 0);
  assert.equal(h.db.auditLogs.length, 0);
});

test('[retrySafe] omitted or non-boolean retrySafe defaults fail-closed and does not retry 1213', async () => {
  const hDefault = createImportHarness({
    faultHook({ sql }) {
      if (sql.includes('FROM data_sources WHERE id = ?')) return mysqlError(1213);
      return null;
    },
  });
  await assert.rejects(
    () => hDefault.repository.withPlatformAdmin('7', async (tx) => hDefault.repository.findSource(tx, '17', { forUpdate: true })),
    (error) => error instanceof AppError && error.statusCode === 503 && error.code === 'TRANSIENT_DB_DEADLOCK',
  );
  assert.equal(hDefault.connections.length, 1);

  let helperAttempts = 0;
  const fakeGateway = {
    async withTransaction(op) {
      helperAttempts += 1;
      return op({});
    },
  };
  await assert.rejects(
    () => runTransactionWithDeadlockRetry({
      dbGateway: fakeGateway,
      retrySafe: 'yes',
      operation: async () => {
        throw mysqlError(1213);
      },
    }),
    (error) => error instanceof AppError && error.statusCode === 503 && error.code === 'TRANSIENT_DB_DEADLOCK',
  );
  assert.equal(helperAttempts, 1);
});

test('[no-retry] business, validation, auth errors, non-1213 DB errors, and AppError with errno 1213 never retry', async () => {
  // 403 FORBIDDEN on non-admin
  const forbidden = createImportHarness({ adminActive: false });
  await assert.rejects(
    () => forbidden.service.create(CREATE_INPUT),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.equal(forbidden.connections.length, 1);

  // 409 IDEMPOTENCY_CONFLICT and 409 BATCH_NOT_CONFIRMABLE
  const h = createImportHarness();
  const created = await h.service.create(CREATE_INPUT);
  let idx = h.connections.length;
  await assert.rejects(
    () => h.service.create({ ...CREATE_INPUT, payload: { ...CREATE_INPUT.payload, originalFilename: 'other.csv' } }),
    (error) => error.statusCode === 409 && error.code === 'IDEMPOTENCY_CONFLICT',
  );
  assert.equal(h.connections.slice(idx).length, 1);

  idx = h.connections.length;
  await assert.rejects(
    () => h.service.confirm({ sourceKind: 'real', authContext: AUTH_CONTEXT, batchId: created.batchId, idempotencyKey: CREATE_INPUT.idempotencyKey }),
    (error) => error.statusCode === 409 && error.code === 'BATCH_NOT_CONFIRMABLE',
  );
  assert.equal(h.connections.slice(idx).length, 1);

  // 422 VALIDATION_ERROR on a batch whose only row is invalid
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: {
      headers: ['title', 'external_ref', 'level'],
      rows: [['Backend', 'https://jobs.example.test/role-1', 'principal']],
      rowCount: 1,
      byteLength: 100,
      fileSha256: 'b'.repeat(64),
      fields: { mapping: JSON.stringify({ title: 'title', external_ref: 'external_ref', level: 'level' }) },
    },
  });
  idx = h.connections.length;
  await assert.rejects(
    () => h.service.confirm({ sourceKind: 'real', authContext: AUTH_CONTEXT, batchId: created.batchId, idempotencyKey: CREATE_INPUT.idempotencyKey }),
    (error) => error.statusCode === 422 && error.code === 'VALIDATION_ERROR',
  );
  assert.equal(h.connections.slice(idx).length, 1);

  // Non-1213/1205 DB error and AppError carrying errno=1213 never retry
  for (const thrown of [
    mysqlError(1045, 'Access denied'),
    Object.assign(new AppError({ statusCode: 409, code: 'CONFLICT_TEST', message: 'Domain conflict' }), { errno: 1213 }),
  ]) {
    let attempts = 0;
    await assert.rejects(
      () => runTransactionWithDeadlockRetry({
        dbGateway: { async withTransaction(op) { attempts += 1; return op({}); } },
        retrySafe: true,
        operation: async () => { throw thrown; },
      }),
      (error) => error === thrown,
    );
    assert.equal(attempts, 1);
  }
});

test('[1213] rollback failure destroys tainted connection and throwing logger.warn does not break retry', async () => {
  let inject = false;
  let confirmStart = 0;
  let warnCalls = 0;
  const throwingLogger = {
    warn() {
      warnCalls += 1;
      throw new Error('logger sink unavailable');
    },
    error() {},
  };

  const h = createImportHarness({
    logger: throwingLogger,
    faultHook({ conn, sql }) {
      if (inject && conn.id === confirmStart + 1 && sql.startsWith('INSERT INTO job_postings')) {
        return mysqlError(1213);
      }
      return null;
    },
    rollbackErrorHook(conn) {
      if (inject && conn.id === confirmStart + 1) {
        return new Error('socket lost during rollback');
      }
      return null;
    },
  });

  const created = await h.service.create(CREATE_INPUT);
  await h.service.preview({
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    csvImport: makeCsvImport(),
  });

  confirmStart = h.connections.length;
  inject = true;
  const result = await h.service.confirm({
    sourceKind: 'real',
    authContext: AUTH_CONTEXT,
    batchId: created.batchId,
    idempotencyKey: CREATE_INPUT.idempotencyKey,
    requestId: REQUEST_ID,
  });

  assert.deepEqual(result, { batchId: created.batchId, status: 'committed', committedRowCount: 1, duplicateRowCount: 0, replayed: false });
  const confirmConns = h.connections.slice(confirmStart);
  assert.equal(confirmConns.length, 2);
  assert.equal(confirmConns[0].destroyed, true);
  assert.equal(confirmConns[0].released, false);
  assert.equal(confirmConns[1].destroyed, false);
  assert.equal(confirmConns[1].released, true);
  assert.equal(confirmConns[1].committed, 1);
  assert.equal(warnCalls, 1);
  assert.equal(h.db.postings.length, 1);
  assert.equal(h.db.auditLogs.length, 1);
});
