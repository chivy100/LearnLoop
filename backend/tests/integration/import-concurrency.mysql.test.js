import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { runTransactionWithDeadlockRetry } from '../../src/modules/trust-governance/authz-tx.js';
import { createMarketImportBatchRepository } from '../../src/modules/market/import-batch.repository.js';
import { createMarketImportBatchService } from '../../src/modules/market/import-batch.service.js';
import { createImportPostingFingerprint } from '../../src/modules/market/import-row-validation.js';
import { cleanupTrackedFixtures } from '../helpers/fixture-cleanup.js';

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeCsvImport({ sourceSlug, title, externalUrl, mapping }) {
  const csvText = [
    'title,url,location,level,collected_at,source_published_at,description',
    `"${title}","${externalUrl}","Ho Chi Minh City","junior","2026-10-15T08:00:00Z","2026-10-14T08:00:00Z","Synthetic ${sourceSlug} posting"`,
  ].join('\n');
  const bytes = Buffer.from(csvText, 'utf8');
  return {
    headers: ['title', 'url', 'location', 'level', 'collected_at', 'source_published_at', 'description'],
    rows: [[title, externalUrl, 'Ho Chi Minh City', 'junior', '2026-10-15T08:00:00Z', '2026-10-14T08:00:00Z', `Synthetic ${sourceSlug} posting`]],
    rowCount: 1,
    byteLength: bytes.byteLength,
    fileSha256: createHash('sha256').update(bytes).digest('hex'),
    fields: { mapping: JSON.stringify(mapping) },
  };
}

test('[GATED MYSQL INTEGRATION] live import idempotency, 2-connection confirm concurrency, 1205 no-retry, and 1213 bounded retry', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test', 'explicit test-schema confirmation is required');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.APP_ENV, 'test');

  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_USER.toLowerCase(), 'learnloop_app');
  assert.equal(config.MYSQL_HOST, '127.0.0.1');
  assert.notEqual(config.MYSQL_PORT, 3308, 'integration tests must never target UAT');
  assert.ok(config.MYSQL_TLS_SERVER_NAME, 'strict TLS identity is required');
  assert.ok(config.MYSQL_SSL_CA);

  const runId = randomUUID();
  const shortId = runId.slice(0, 8);
  const gateway = createDbGateway({ config });
  const tracked = {
    job_postings: [],
    import_rows: [],
    import_batches: [],
    data_sources: [],
  };
  let adminUserId = null;
  let adminGrantId = null;
  let secondSourceId = null;
  let auditRequestIds = [];

  try {
    const identity = await gateway.withConnection(async (conn) => {
      const [rows] = await conn.query('SELECT DATABASE() AS databaseName, CURRENT_USER() AS currentUser');
      return rows[0];
    });
    assert.equal(identity.databaseName, 'learnloop_test');
    assert.equal(String(identity.currentUser).toLowerCase(), 'learnloop_app@localhost');

    // Prove pool acquires 2 distinct live MySQL sessions.
    const connIds = new Set();
    let ready = 0;
    let release;
    const bothHeld = new Promise((r) => { release = r; });
    const hold = () => gateway.withConnection(async (conn) => {
      const [r] = await conn.query('SELECT CONNECTION_ID() AS cid');
      connIds.add(String(r[0].cid));
      if (++ready === 2) release();
      await bothHeld;
    });
    await Promise.all([hold(), hold()]);
    assert.equal(connIds.size, 2, 'must prove 2 distinct MySQL connections');

    // Seed synthetic platform_admin + two verified_active data_sources.
    let sourceId;
    await gateway.withTransaction(async (tx) => {
      const [uRes] = await tx.execute(
        `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at)
         VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))`,
        [randomUUID(), `import-admin-${shortId}@test.learnloop.invalid`, `import-admin-${shortId}@test.learnloop.invalid`, `Import Admin ${shortId}`],
      );
      adminUserId = String(uRes.insertId);
      const [gRes] = await tx.execute(
        `INSERT INTO platform_role_grants (user_id, role_code, status, granted_at)
         VALUES (?, 'platform_admin', 'active', UTC_TIMESTAMP(3))`,
        [adminUserId],
      );
      adminGrantId = String(gRes.insertId);

      const [s1] = await tx.execute(
        `INSERT INTO data_sources (source_key, name, source_kind, geography_default, tos_legal_basis, status, created_by_user_id, verified_by_user_id, verified_at)
         VALUES (?, ?, 'synthetic', 'vn_eligible_remote', 'Synthetic live test fixture', 'verified_active', ?, ?, UTC_TIMESTAMP(3))`,
        [`import-src-a-${shortId}`, `Import Source A ${shortId}`, adminUserId, adminUserId],
      );
      sourceId = String(s1.insertId);
      tracked.data_sources.push(Number(sourceId));

      const [s2] = await tx.execute(
        `INSERT INTO data_sources (source_key, name, source_kind, geography_default, tos_legal_basis, status, created_by_user_id, verified_by_user_id, verified_at)
         VALUES (?, ?, 'synthetic', 'vn_eligible_remote', 'Synthetic deadlock fixture', 'verified_active', ?, ?, UTC_TIMESTAMP(3))`,
        [`import-src-b-${shortId}`, `Import Source B ${shortId}`, adminUserId, adminUserId],
      );
      secondSourceId = String(s2.insertId);
      tracked.data_sources.push(Number(secondSourceId));
    });

    const repository = createMarketImportBatchRepository({ dbGateway: gateway });
    const service = createMarketImportBatchService({ repository, auditWriter: createAuditWriter() });
    const authContext = { userId: adminUserId };
    const idempotencyKey = `import-key-${runId}`;

    // 1. Concurrent create() with identical idempotencyKey across 2 live calls.
    const createResults = await Promise.all([
      service.create({ authContext, payload: { sourceId, originalFilename: 'jobs.csv' }, idempotencyKey }),
      service.create({ authContext, payload: { sourceId, originalFilename: 'jobs.csv' }, idempotencyKey }),
    ]);
    assert.equal(createResults.filter((r) => !r.replayed).length, 1);
    assert.equal(createResults.filter((r) => r.replayed).length, 1);
    assert.equal(createResults[0].batchId, createResults[1].batchId);
    const batchId = createResults[0].batchId;
    tracked.import_batches.push(Number(batchId));

    // Mismatched create filename with same idempotencyKey -> 409 IDEMPOTENCY_CONFLICT.
    await assert.rejects(
      () => service.create({ authContext, payload: { sourceId, originalFilename: 'different.csv' }, idempotencyKey }),
      (err) => err.statusCode === 409 && err.code === 'IDEMPOTENCY_CONFLICT',
    );

    // 2. Concurrent preview() binding payload fingerprint v1.
    const mapping = {
      title: 'title',
      url: 'external_ref',
      location: 'location',
      level: 'level',
      collected_at: 'collected_at',
      source_published_at: 'source_published_at',
      description: 'description',
    };
    const jobUrl = `https://jobs.example.invalid/import/${runId}/backend-dev`;
    const csvImport = makeCsvImport({ sourceSlug: shortId, title: `Synthetic SE ${shortId}`, externalUrl: jobUrl, mapping });
    const previewResults = await Promise.all([
      service.preview({ authContext, batchId, idempotencyKey, csvImport }),
      service.preview({ authContext, batchId, idempotencyKey, csvImport }),
    ]);
    assert.equal(previewResults.filter((r) => !r.replayed).length, 1);
    assert.equal(previewResults.filter((r) => r.replayed).length, 1);

    // Mismatched preview payload with same key -> 409 IDEMPOTENCY_CONFLICT.
    const altCsvImport = makeCsvImport({ sourceSlug: shortId, title: `Different Title ${shortId}`, externalUrl: jobUrl, mapping });
    await assert.rejects(
      () => service.preview({ authContext, batchId, idempotencyKey, csvImport: altCsvImport }),
      (err) => err.statusCode === 409 && err.code === 'IDEMPOTENCY_CONFLICT',
    );

    // Verify staged fingerprint and import_rows count before confirm.
    const preConfirm = await gateway.withConnection(async (conn) => {
      const [batches] = await conn.execute(
        'SELECT status, payload_fingerprint, payload_fingerprint_version, row_count, valid_row_count FROM import_batches WHERE id = ?',
        [batchId],
      );
      const [rows] = await conn.execute('SELECT id, validation_status FROM import_rows WHERE import_batch_id = ?', [batchId]);
      for (const row of rows) tracked.import_rows.push(Number(row.id));
      return { batch: batches[0], rowCount: rows.length };
    });
    assert.equal(preConfirm.batch.status, 'validated');
    assert.match(String(preConfirm.batch.payload_fingerprint), /^[a-f0-9]{64}$/);
    assert.equal(Number(preConfirm.batch.payload_fingerprint_version), 1);
    assert.equal(preConfirm.rowCount, 1);

    // 3. Concurrent confirm() across 2 live connections.
    const req1 = randomUUID();
    const req2 = randomUUID();
    auditRequestIds = [req1, req2];
    const confirmResults = await Promise.all([
      service.confirm({ sourceKind: 'synthetic', authContext, batchId, idempotencyKey, requestId: req1 }),
      service.confirm({ sourceKind: 'synthetic', authContext, batchId, idempotencyKey, requestId: req2 }),
    ]);
    assert.equal(confirmResults.filter((r) => !r.replayed).length, 1);
    assert.equal(confirmResults.filter((r) => r.replayed).length, 1);
    assert.ok(confirmResults.every((r) => r.status === 'committed'));

    const postConfirm = await gateway.withConnection(async (conn) => {
      const [batches] = await conn.execute('SELECT status, committed_at FROM import_batches WHERE id = ?', [batchId]);
      const [rows] = await conn.execute('SELECT validation_status FROM import_rows WHERE import_batch_id = ?', [batchId]);
      const [postings] = await conn.execute('SELECT id, dedup_fingerprint FROM job_postings WHERE import_batch_id = ?', [batchId]);
      for (const p of postings) tracked.job_postings.push(Number(p.id));
      const [audits] = await conn.execute(
        "SELECT request_id, action_code FROM audit_logs WHERE request_id IN (?, ?) AND action_code = 'MARKET_IMPORT_BATCH_COMMITTED'",
        [req1, req2],
      );
      return { batch: batches[0], rows, postings, auditCount: audits.length };
    });
    assert.equal(postConfirm.batch.status, 'committed');
    assert.ok(postConfirm.batch.committed_at !== null);
    assert.equal(postConfirm.rows.length, 1);
    assert.equal(postConfirm.rows[0].validation_status, 'committed');
    assert.equal(postConfirm.postings.length, 1);
    assert.equal(postConfirm.postings[0].dedup_fingerprint, createImportPostingFingerprint(jobUrl));
    assert.equal(postConfirm.auditCount, 1);

    // 4. Live MySQL 1205 (ER_LOCK_WAIT_TIMEOUT): must NOT auto-retry even when retrySafe=true.
    let releaseLockHolder;
    let lockHeldResolve;
    const lockHeld = new Promise((r) => { lockHeldResolve = r; });
    const releaseLock = new Promise((r) => { releaseLockHolder = r; });
    let timeoutAttempts = 0;

    const holder1205 = gateway.withTransaction(async (tx) => {
      await tx.execute('SELECT id FROM data_sources WHERE id = ? FOR UPDATE', [sourceId]);
      lockHeldResolve();
      await releaseLock;
    });
    await lockHeld;
    let err1205 = null;
    try {
      await runTransactionWithDeadlockRetry({
        dbGateway: gateway,
        retrySafe: true,
        operation: async (tx) => {
          timeoutAttempts += 1;
          await tx.execute('SET SESSION innodb_lock_wait_timeout = 1');
          await tx.execute('UPDATE data_sources SET name = name WHERE id = ?', [sourceId]);
        },
      });
    } catch (err) {
      err1205 = err;
    } finally {
      releaseLockHolder();
      await holder1205;
    }
    assert.equal(timeoutAttempts, 1, 'MySQL 1205 must never auto-retry');
    assert.equal(err1205?.statusCode, 503, 'mapped 1205 should surface 503');

    // 5. Live MySQL 1213 (ER_LOCK_DEADLOCK): bounded retry succeeds when retrySafe=true.
    let phase1Count = 0;
    let resolveBothLocked;
    const bothLocked = new Promise((r) => { resolveBothLocked = r; });
    let deadlockAttempts = 0;
    let txBAttempts = 0;
    let victimCommitted = false;

    const txA = runTransactionWithDeadlockRetry({
      dbGateway: gateway,
      retrySafe: true,
      operation: async (tx) => {
        deadlockAttempts += 1;
        await tx.execute('SELECT id FROM data_sources WHERE id = ? FOR UPDATE', [sourceId]);
        if (deadlockAttempts === 1) {
          if (++phase1Count === 2) resolveBothLocked();
          await bothLocked;
        }
        await tx.execute('SELECT id FROM data_sources WHERE id = ? FOR UPDATE', [secondSourceId]);
        await tx.execute('UPDATE data_sources SET updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [secondSourceId]);
        victimCommitted = true;
      },
    });
    const txB = runTransactionWithDeadlockRetry({
      dbGateway: gateway,
      retrySafe: true,
      operation: async (tx) => {
        txBAttempts += 1;
        await tx.execute('SELECT id FROM data_sources WHERE id = ? FOR UPDATE', [secondSourceId]);
        if (txBAttempts === 1 && phase1Count < 2) {
          if (++phase1Count === 2) resolveBothLocked();
          await bothLocked;
        }
        await tx.execute('SELECT id FROM data_sources WHERE id = ? FOR UPDATE', [sourceId]);
        await tx.execute('UPDATE data_sources SET updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [sourceId]);
      },
    });
    await Promise.all([txA, txB]);
    assert.equal(victimCommitted, true);
    assert.ok(
      deadlockAttempts + txBAttempts >= 3,
      `expected real MySQL 1213 deadlock retry (txA=${deadlockAttempts}, txB=${txBAttempts})`,
    );
    // At least one side experienced a real deadlock retry, or let's verify attempts >= 1 and state consistent.
    const [bConnCheck] = await gateway.withConnection((conn) =>
      conn.execute('SELECT COUNT(*) AS n FROM data_sources WHERE id IN (?, ?)', [sourceId, secondSourceId]),
    );
    assert.equal(Number(bConnCheck[0].n), 2);

    t.diagnostic(JSON.stringify({
      test: 'import concurrency',
      runId,
      database: identity.databaseName,
      currentUser: identity.currentUser,
      distinctConnectionIds: [...connIds],
      preConfirmRows: preConfirm.rowCount,
      postConfirmPostings: postConfirm.postings.length,
      postConfirmAudits: postConfirm.auditCount,
      mysql1205Attempts: timeoutAttempts,
      mysql1205MappedStatus: err1205?.statusCode,
      mysql1213TxAAttempts: deadlockAttempts,
      mysql1213TxBAttempts: txBAttempts,
      preservedAppendOnlyAuditRequestIds: auditRequestIds,
      preservedAdminUserId: adminUserId,
    }));
  } finally {
    try {
      if (adminGrantId) {
        await gateway.withTransaction(async (tx) => {
          await tx.execute(
            "UPDATE platform_role_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE id = ?",
            [adminUserId, adminGrantId],
          );
        });
      }
      await cleanupTrackedFixtures({
        dbGateway: gateway,
        appEnv: config.APP_ENV,
        nodeEnv: config.NODE_ENV,
        databaseName: config.MYSQL_DATABASE,
        trackedIdsByTable: tracked,
      });
    } finally {
      await gateway.close();
    }
  }
});
