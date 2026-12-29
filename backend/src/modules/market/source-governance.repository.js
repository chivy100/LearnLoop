import { runListQuery } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { runTransactionWithDeadlockRetry } from '../trust-governance/authz-tx.js';
import { normalizeMarketSourceId } from './import-source-preflight.js';

const SOURCE_COLUMNS = `id, source_key, name, publisher_owner, reference_url, evidence_reference_url,
  source_kind, geography_default, tos_legal_basis, tos_data_rights_notes, rubric_score_json, status,
  created_by_user_id, verified_by_user_id, verified_at, created_at, updated_at`;

function toDto(row) {
  if (!row) return null;
  let rubric = row.rubric_score_json ?? null;
  if (typeof rubric === 'string') rubric = JSON.parse(rubric);
  return Object.freeze({
    id: String(row.id),
    sourceKey: row.source_key,
    name: row.name,
    publisherOwner: row.publisher_owner,
    referenceUrl: row.reference_url,
    evidenceReferenceUrl: row.evidence_reference_url,
    sourceKind: row.source_kind,
    geographyScope: row.geography_default,
    legalBasis: row.tos_legal_basis,
    tosAndDataRightsNotes: row.tos_data_rights_notes,
    rubric,
    status: row.status,
    createdByUserId: String(row.created_by_user_id),
    verifiedByUserId: row.verified_by_user_id === null ? null : String(row.verified_by_user_id),
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') throw new TypeError('Market source repository requires an active transaction');
}

/** All source reads and writes repeat the Platform Admin check in the same connection transaction. */
export function createMarketSourceRepository({ dbGateway, logger = null } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createMarketSourceRepository requires a transaction-capable DbGateway');
  }

  /** `retrySafe` is for reads only: a deadlock then repeats the whole transaction. */
  async function withPlatformAdmin(actorUserId, callback, { retrySafe = false } = {}) {
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }
    const operation = async (tx) => {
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
    };
    return runTransactionWithDeadlockRetry({ dbGateway, operation, retrySafe, logger, logContext: 'Market source read' });
  }

  return Object.freeze({
    withPlatformAdmin,
    async list(tx, { after = null, limit = 25, status = null } = {}) {
      requireTransaction(tx);
      const clauses = [];
      const params = [];
      if (after !== null) {
        clauses.push('id < ?');
        params.push(normalizeMarketSourceId(after));
      }
      if (status !== null) {
        clauses.push('status = ?');
        params.push(status);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const [rows] = await tx.execute(
        `SELECT ${SOURCE_COLUMNS} FROM data_sources ${where} ORDER BY id DESC LIMIT ?`,
        [...params, limit],
      );
      return Object.freeze(rows.map(toDto));
    },
    async search(tx, list, status = null) {
      requireTransaction(tx);
      const where = status === null ? '' : 'WHERE status = ?';
      const found = await runListQuery(tx, `SELECT ${SOURCE_COLUMNS} FROM data_sources ${where}`, status === null ? [] : [status], list);
      return { items: found.rows.map(toDto), pagination: found.pagination };
    },
    async findById(tx, sourceId, { forUpdate = false } = {}) {
      requireTransaction(tx);
      const id = normalizeMarketSourceId(sourceId);
      const [rows] = await tx.execute(
        `SELECT ${SOURCE_COLUMNS} FROM data_sources WHERE id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
        [id],
      );
      return toDto(rows[0] ?? null);
    },
    // Whoever last wrote the vetting sheet: the audit log records each creation and edit.
    async findLastAuthorId(tx, sourceId) {
      requireTransaction(tx);
      const id = normalizeMarketSourceId(sourceId);
      const [rows] = await tx.execute(
        `SELECT actor_user_id FROM audit_logs
         WHERE target_type = 'data_source' AND target_ref = ? AND action_code IN ('MARKET_SOURCE_CREATED', 'MARKET_SOURCE_UPDATED')
         ORDER BY id DESC LIMIT 1`,
        [String(id)],
      );
      return rows[0]?.actor_user_id == null ? null : String(rows[0].actor_user_id);
    },
    async insert(tx, { sourceKey, metadata, actorUserId }) {
      requireTransaction(tx);
      const [result] = await tx.execute(
        `INSERT INTO data_sources
          (source_key, name, publisher_owner, reference_url, evidence_reference_url, source_kind,
           geography_default, tos_legal_basis, tos_data_rights_notes, rubric_score_json, status, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?)`,
        [
          sourceKey,
          metadata.name,
          metadata.publisherOwner,
          metadata.referenceUrl,
          metadata.evidenceReferenceUrl,
          metadata.sourceKind,
          metadata.geographyScope,
          metadata.legalBasis,
          metadata.tosAndDataRightsNotes,
          JSON.stringify(metadata.rubric),
          actorUserId,
        ],
      );
      const [idRows] = await tx.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
      const id = idRows[0]?.id;
      if (id === undefined || result?.affectedRows !== 1) {
        throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Market source could not be created' });
      }
      return String(id);
    },
    async updateMetadata(tx, sourceId, metadata) {
      requireTransaction(tx);
      const id = normalizeMarketSourceId(sourceId);
      await tx.execute(
        `UPDATE data_sources
         SET name = ?, publisher_owner = ?, reference_url = ?, evidence_reference_url = ?, source_kind = ?,
             geography_default = ?, tos_legal_basis = ?, tos_data_rights_notes = ?, rubric_score_json = ?,
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [
          metadata.name,
          metadata.publisherOwner,
          metadata.referenceUrl,
          metadata.evidenceReferenceUrl,
          metadata.sourceKind,
          metadata.geographyScope,
          metadata.legalBasis,
          metadata.tosAndDataRightsNotes,
          JSON.stringify(metadata.rubric),
          id,
        ],
      );
    },
    async transition(tx, sourceId, { status, actorUserId }) {
      requireTransaction(tx);
      const id = normalizeMarketSourceId(sourceId);
      await tx.execute(
        `UPDATE data_sources
         SET status = ?,
             verified_by_user_id = CASE WHEN ? = 'verified_active' THEN ? ELSE verified_by_user_id END,
             verified_at = CASE WHEN ? = 'verified_active' THEN UTC_TIMESTAMP(3) ELSE verified_at END,
             updated_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [status, status, actorUserId, status, id],
      );
    },
  });
}
