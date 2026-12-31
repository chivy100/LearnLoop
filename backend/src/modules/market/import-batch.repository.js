import { AppError } from '../../shared/errors/app-error.js';
import { runTransactionWithDeadlockRetry } from '../trust-governance/authz-tx.js';
import { normalizeMarketSourceId } from './import-source-preflight.js';

function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') {
    throw new TypeError('Market import repository requires an active transaction');
  }
}

function toBatch(row) {
  if (!row) return null;
  return Object.freeze({
    id: String(row.id),
    dataSourceId: String(row.data_source_id),
    uploadedByUserId: String(row.uploaded_by_user_id),
    idempotencyKey: row.idempotency_key,
    originalFilename: row.original_filename,
    fileSizeBytes: Number(row.file_size_bytes),
    rowCount: Number(row.row_count),
    validRowCount: Number(row.valid_row_count),
    errorRowCount: Number(row.error_row_count),
    status: row.status,
    payloadFingerprint: row.payload_fingerprint ?? null,
    payloadFingerprintVersion: row.payload_fingerprint_version === null || row.payload_fingerprint_version === undefined
      ? null : Number(row.payload_fingerprint_version),
  });
}

/** Repository for the staged import lifecycle and atomic posting projection. */
export function createMarketImportBatchRepository({ dbGateway, logger = null } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createMarketImportBatchRepository requires a transaction-capable DbGateway');
  }

  return Object.freeze({
    async withPlatformAdmin(actorUserId, callback, { retrySafe = false } = {}) {
      if (actorUserId === undefined || actorUserId === null) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      return runTransactionWithDeadlockRetry({
        dbGateway,
        retrySafe,
        logger,
        logContext: 'Market import transaction',
        operation: async (tx) => {
          const [admins] = await tx.execute(
            `SELECT u.id
             FROM users AS u
             JOIN platform_role_grants AS prg ON prg.user_id = u.id
             WHERE u.id = ? AND u.status = 'active'
               AND prg.role_code = 'platform_admin' AND prg.status = 'active'
             ORDER BY prg.id ASC LIMIT 1 FOR UPDATE`,
            [actorUserId],
          );
          if (!admins[0]) {
            throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
          }
          return callback(tx, String(admins[0].id));
        },
      });
    },

    async findSource(tx, sourceId, { forUpdate = false } = {}) {
      requireTransaction(tx);
      const id = normalizeMarketSourceId(sourceId);
      const [rows] = await tx.execute(
        `SELECT id, status, source_kind, geography_default FROM data_sources WHERE id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
        [id],
      );
      const row = rows[0];
      return row ? Object.freeze({ id: String(row.id), status: row.status, sourceKind: row.source_kind, geographyDefault: row.geography_default }) : null;
    },

    async findByIdempotencyKey(tx, idempotencyKey, { forUpdate = false } = {}) {
      requireTransaction(tx);
      const [rows] = await tx.execute(
        `SELECT id, data_source_id, uploaded_by_user_id, idempotency_key, original_filename,
                file_size_bytes, row_count, valid_row_count, error_row_count, status,
                payload_fingerprint, payload_fingerprint_version
         FROM import_batches WHERE idempotency_key = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
        [idempotencyKey],
      );
      return toBatch(rows[0] ?? null);
    },

    async insertCreated(tx, { sourceId, actorUserId, idempotencyKey, originalFilename }) {
      requireTransaction(tx);
      await tx.execute(
        `INSERT INTO import_batches
          (data_source_id, uploaded_by_user_id, idempotency_key, original_filename,
           file_size_bytes, row_count, valid_row_count, error_row_count, status)
         VALUES (?, ?, ?, ?, 0, 0, 0, 0, 'created')`,
        [normalizeMarketSourceId(sourceId), actorUserId, idempotencyKey, originalFilename],
      );
      const [rows] = await tx.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
      const id = rows[0]?.id;
      if (id === undefined) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Import batch could not be created' });
      }
      return String(id);
    },

    async findBatchById(tx, batchId, { forUpdate = false } = {}) {
      requireTransaction(tx);
      const [rows] = await tx.execute(
        `SELECT id, data_source_id, uploaded_by_user_id, idempotency_key, original_filename,
                file_size_bytes, row_count, valid_row_count, error_row_count, status,
                payload_fingerprint, payload_fingerprint_version
         FROM import_batches WHERE id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
        [batchId],
      );
      return toBatch(rows[0] ?? null);
    },

    async cancelBatch(tx, batchId, expectedStatus) {
      requireTransaction(tx);
      if (!['created', 'uploaded', 'mapped', 'validated'].includes(expectedStatus)) {
        throw new TypeError('Import batch cancellation requires a cancellable locked status');
      }
      const [result] = await tx.execute(
        `UPDATE import_batches SET status = 'cancelled', updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND status = ?`,
        [batchId, expectedStatus],
      );
      if (result?.affectedRows !== 1) {
        throw new AppError({ statusCode: 409, code: 'BATCH_NOT_CANCELLABLE', message: 'Import batch changed before cancellation' });
      }
      return Object.freeze({ batchId: String(batchId), status: 'cancelled' });
    },

    async insertPostings(tx, rows) {
      requireTransaction(tx);
      if (!Array.isArray(rows) || rows.length === 0) return;
      for (let offset = 0; offset < rows.length; offset += 100) {
        const chunk = rows.slice(offset, offset + 100);
        const values = chunk.map(() => '(?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, UTC_TIMESTAMP(3)), ?, ?, ?, ?, ?)').join(', ');
        const params = [];
        for (const row of chunk) {
          params.push(
            row.dataSourceId,
            row.importBatchId,
            row.title,
            row.companyName ?? null,
            row.canonicalRoleId ?? null,
            row.careerLevel,
            row.geographyScope,
            row.locationLabel,
            row.descriptionSummary,
            row.sourceUrl,
            row.collectedAt,
            row.sourcePublishedAt,
            row.freshnessStatus,
            row.dedupFingerprint,
            row.sourceUrlFingerprint ?? row.dedupFingerprint ?? null,
            'source_url_v1',
          );
        }
        const [result] = await tx.execute(
          `INSERT INTO job_postings
            (data_source_id, import_batch_id, external_record_id, title, company_name, canonical_role_id,
             career_level, geography_scope, location_label, description_summary, source_url,
             collected_at, source_published_at, freshness_status, dedup_fingerprint, source_url_fingerprint, fingerprint_version)
           VALUES ${values}`,
          params,
        );
        if (result?.affectedRows !== chunk.length) {
          throw new AppError({
            statusCode: 500,
            code: 'INTERNAL_ERROR',
            message: 'Job postings projection did not insert the expected row count',
          });
        }
      }
    },

    /** Active roles, and every name, code and alias of an active skill. */
    async loadTaxonomy(tx) {
      requireTransaction(tx);
      const [roles] = await tx.execute(
        "SELECT id, code, name, domain_track FROM canonical_roles WHERE status = 'active' ORDER BY id ASC",
      );
      const [skillTerms] = await tx.execute(
        `SELECT id, name, name AS term, 1 AS priority FROM canonical_skills WHERE status = 'active'
         UNION ALL SELECT id, name, code, 2 FROM canonical_skills WHERE status = 'active'
         UNION ALL SELECT s.id, s.name, a.alias_display, 3
           FROM skill_aliases AS a JOIN canonical_skills AS s ON s.id = a.canonical_skill_id AND s.status = 'active'
         ORDER BY priority ASC, id ASC`,
      );
      return {
        roles: roles.map((row) => ({ id: String(row.id), code: row.code, name: row.name, domainTrack: row.domain_track })),
        skillTerms: skillTerms.map((row) => ({ id: String(row.id), name: row.name, term: row.term })),
      };
    },

    async linkPostingSkills(tx, batchId, links) {
      requireTransaction(tx);
      const [postings] = await tx.execute(
        'SELECT id, source_url_fingerprint FROM job_postings WHERE import_batch_id = ?', [batchId],
      );
      const idByFingerprint = new Map(postings.map((row) => [row.source_url_fingerprint, row.id]));
      const pairs = links.flatMap(({ urlFingerprint, skillIds }) => {
        const postingId = idByFingerprint.get(urlFingerprint);
        if (postingId === undefined) {
          throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'An imported posting could not be linked to its skills' });
        }
        return skillIds.map((skillId) => [postingId, skillId]);
      });
      for (let offset = 0; offset < pairs.length; offset += 500) {
        const chunk = pairs.slice(offset, offset + 500);
        await tx.execute(
          `INSERT INTO job_posting_skills (job_posting_id, canonical_skill_id, extraction_source)
           VALUES ${chunk.map(() => "(?, ?, 'import')").join(', ')}`,
          chunk.flat(),
        );
      }
    },

    async insertImportReport(tx, report) {
      requireTransaction(tx);
      const [inserted] = await tx.execute(
        `INSERT INTO market_reports
          (public_id, canonical_role_id, geography_scope, period_start_date, period_end_date, sample_size,
           freshness_unknown_count, provenance_summary, metrics_snapshot_json, generated_by_user_id,
           generated_at, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [report.publicId, report.geographyScope, report.periodStart, report.periodEnd, report.sampleSize,
          report.freshnessUnknownCount, `${report.sampleSize} job posting(s) imported from a CSV file for one vetted source.`,
          JSON.stringify(report.snapshot), report.generatedByUserId],
      );
      await tx.execute(
        `INSERT INTO market_report_sources (market_report_id, data_source_id, record_count_contributed, created_at, updated_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [inserted.insertId, normalizeMarketSourceId(report.sourceId), report.sampleSize],
      );
    },

    async commitBatch(tx, batchId, { committedRowNumbers, duplicateRowNumbers } = {}) {
      requireTransaction(tx);
      const committed = [...new Set(committedRowNumbers ?? [])];
      const duplicates = [...new Set(duplicateRowNumbers ?? [])];
      for (let offset = 0; offset < duplicates.length; offset += 500) {
        const chunk = duplicates.slice(offset, offset + 500);
        const placeholders = chunk.map(() => '?').join(', ');
        const [result] = await tx.execute(
          `UPDATE import_rows SET validation_status = 'duplicate_skipped',
             error_code = 'DUPLICATE_EXISTING', error_message = 'Source URL was imported before confirmation'
           WHERE import_batch_id = ? AND validation_status = 'valid' AND \`row_number\` IN (${placeholders})`,
          [batchId, ...chunk],
        );
        if (result?.affectedRows !== chunk.length) {
          throw new AppError({ statusCode: 409, code: 'BATCH_STATE_CHANGED', message: 'Import rows changed before confirmation' });
        }
      }
      for (let offset = 0; offset < committed.length; offset += 500) {
        const chunk = committed.slice(offset, offset + 500);
        const placeholders = chunk.map(() => '?').join(', ');
        const [result] = await tx.execute(
          `UPDATE import_rows SET validation_status = 'committed', error_code = NULL, error_message = NULL
           WHERE import_batch_id = ? AND validation_status = 'valid' AND \`row_number\` IN (${placeholders})`,
          [batchId, ...chunk],
        );
        if (result?.affectedRows !== chunk.length) {
          throw new AppError({ statusCode: 409, code: 'BATCH_STATE_CHANGED', message: 'Import rows changed before confirmation' });
        }
      }
      const [result] = await tx.execute(
        `UPDATE import_batches SET status = 'committed', committed_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND status = 'validated' AND payload_fingerprint IS NOT NULL AND payload_fingerprint_version = 1`,
        [batchId],
      );
      if (result?.affectedRows !== 1) {
        throw new AppError({ statusCode: 409, code: 'BATCH_STATE_CHANGED', message: 'Import batch changed before confirmation' });
      }
      return Object.freeze({ committedRowCount: committed.length, duplicateRowCount: duplicates.length });
    },

    async stageMappedRows(tx, batchId, { fileSizeBytes, rowCount, columnMapping, payloadFingerprint, fingerprintVersion, rows }) {
      requireTransaction(tx);
      for (let offset = 0; offset < rows.length; offset += 250) {
        const chunk = rows.slice(offset, offset + 250);
        const values = chunk.map((_row) => '(?, ?, ?, ?, ?, ?)').join(', ');
        const params = [];
        for (let index = 0; index < chunk.length; index += 1) {
          const row = chunk[index];
          const firstError = row.errors?.[0];
          params.push(batchId, offset + index + 1, JSON.stringify(row), row.validationStatus,
            firstError?.code ?? null, firstError?.message?.slice(0, 500) ?? null);
        }
        await tx.execute(
          `INSERT INTO import_rows (import_batch_id, \`row_number\`, raw_row_json, validation_status, error_code, error_message)
           VALUES ${values}`,
          params,
        );
      }
      const [result] = await tx.execute(
        `UPDATE import_batches
         SET file_size_bytes = ?, row_count = ?, valid_row_count = ?, error_row_count = ?, column_mapping_json = ?,
             payload_fingerprint = ?, payload_fingerprint_version = ?, status = 'validated',
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND status = 'created' AND payload_fingerprint IS NULL`,
        [fileSizeBytes, rowCount, rows.filter((row) => row.validationStatus === 'valid').length,
          rows.filter((row) => row.validationStatus !== 'valid').length, JSON.stringify(columnMapping),
          payloadFingerprint, fingerprintVersion, batchId],
      );
      if (result?.affectedRows !== 1) {
        throw new AppError({ statusCode: 409, code: 'BATCH_NOT_PREVIEWABLE', message: 'Import batch changed while preview was being staged' });
      }
    },

    async findExistingPostingsBySourceUrls(tx, sourceId, sourceUrls, { forUpdate = false } = {}) {
      requireTransaction(tx);
      if (!Array.isArray(sourceUrls) || sourceUrls.length === 0) return [];
      const results = [];
      const uniqueUrls = [...new Set(sourceUrls)];
      const lockClause = forUpdate ? ' FOR UPDATE' : '';
      for (let offset = 0; offset < uniqueUrls.length; offset += 200) {
        const chunk = uniqueUrls.slice(offset, offset + 200);
        const placeholders = chunk.map(() => '?').join(', ');
        const [rows] = await tx.execute(
          `SELECT source_url, title, company_name, location_label, description_summary
           FROM job_postings
           WHERE data_source_id = ? AND source_url IN (${placeholders})${lockClause}`,
          [normalizeMarketSourceId(sourceId), ...chunk],
        );
        results.push(...rows.map((row) => Object.freeze({
          sourceUrl: row.source_url,
          title: row.title,
          companyName: row.company_name,
          locationLabel: row.location_label,
          descriptionSummary: row.description_summary,
        })));
      }
      return results;
    },

    async findStagedRows(tx, batchId) {
      requireTransaction(tx);
      const [rows] = await tx.execute(
        `SELECT \`row_number\`, raw_row_json, validation_status, error_code, error_message
         FROM import_rows WHERE import_batch_id = ? ORDER BY \`row_number\` ASC`,
        [batchId],
      );
      return rows.map((row) => {
        let parsed;
        try { parsed = typeof row.raw_row_json === 'string' ? JSON.parse(row.raw_row_json) : row.raw_row_json; }
        catch { throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Stored import preview is invalid' }); }
        return Object.freeze({
          rowNumber: Number(row.row_number),
          ...parsed,
          validationStatus: row.validation_status,
          status: parsed.status ?? (row.validation_status === 'valid' ? 'new_eligible' : 'invalid'),
          errors: parsed.errors ?? (row.error_code ? [{ code: row.error_code, message: row.error_message }] : []),
        });
      });
    },
  });
}

/** Read-only repository adapter. Callers must repeat source eligibility inside the eventual confirm transaction. */
export function createMarketImportSourceRepositories({ dbGateway } = {}) {
  if (typeof dbGateway?.withConnection !== 'function') {
    throw new Error('createMarketImportSourceRepositories requires DbGateway.withConnection');
  }

  return Object.freeze({
    identityRepository: Object.freeze({
      async findActivePlatformAdminByUserId(userId) {
        return dbGateway.withConnection(async (conn) => {
          const [rows] = await conn.execute(
            `SELECT u.id
             FROM users AS u
             WHERE u.id = ?
               AND u.status = 'active'
               AND EXISTS (
                 SELECT 1
                 FROM platform_role_grants AS prg
                 WHERE prg.user_id = u.id
                   AND prg.role_code = 'platform_admin'
                   AND prg.status = 'active'
               )
             LIMIT 1`,
            [userId],
          );
          return rows[0] ?? null;
        });
      },
    }),
    sourceRepository: Object.freeze({
      async findById(sourceId) {
        return dbGateway.withConnection(async (conn) => {
          const [rows] = await conn.execute(
            `SELECT id, source_key, source_kind, geography_default, status
             FROM data_sources
             WHERE id = ?
             LIMIT 1`,
            [sourceId],
          );
          const row = rows[0];
          return row ? Object.freeze({
            id: row.id,
            sourceKey: row.source_key,
            sourceKind: row.source_kind,
            geographyDefault: row.geography_default,
            status: row.status,
          }) : null;
        });
      },
    }),
  });
}
