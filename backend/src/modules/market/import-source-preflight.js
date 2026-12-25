import { AppError } from '../../http/error-envelope.js';

const MAX_UNSIGNED_BIGINT = 18_446_744_073_709_551_615n;

export function normalizeMarketSourceId(value) {
  const text = typeof value === 'number' && Number.isSafeInteger(value)
    ? String(value)
    : typeof value === 'string'
      ? value
      : '';
  if (!/^[1-9][0-9]{0,19}$/.test(text) || BigInt(text) > MAX_UNSIGNED_BIGINT) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Source identifier is invalid',
      details: [{ field: 'sourceId', issue: 'INVALID_IDENTIFIER', message: 'Source identifier must be a positive integer' }],
    });
  }
  return text;
}

/**
 * Source prerequisite shared by callers. Inputs must come from
 * authenticated middleware and live repository reads, never client role claims.
 * Market sources are platform-global in migration 002; no organization scope is
 * accepted here. Batch ownership is checked separately on every later operation.
 */
export function createImportSourcePreflight({ identityRepository, sourceRepository } = {}) {
  if (typeof identityRepository?.findActivePlatformAdminByUserId !== 'function') {
    throw new Error('createImportSourcePreflight requires a live platform-admin identity lookup');
  }
  if (typeof sourceRepository?.findById !== 'function') {
    throw new Error('createImportSourcePreflight requires a market source lookup');
  }

  return async function preflightImportSource({ authContext, sourceId } = {}) {
    const actorUserId = authContext?.userId;
    if (actorUserId === undefined || actorUserId === null) {
      throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    }

    const liveAdmin = await identityRepository.findActivePlatformAdminByUserId(actorUserId);
    if (!liveAdmin) {
      throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
    }

    const normalizedSourceId = normalizeMarketSourceId(sourceId);
    const source = await sourceRepository.findById(normalizedSourceId);
    if (!source) {
      throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Market data source not found' });
    }
    if (String(source.id) !== normalizedSourceId) {
      throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Market data source not found' });
    }
    if (source.status !== 'verified_active') {
      throw new AppError({
        statusCode: 409,
        code: 'DATA_SOURCE_NOT_IMPORTABLE',
        message: 'Market data source is not verified and active',
      });
    }

    return Object.freeze({
      sourceId: normalizedSourceId,
      sourceKey: source.sourceKey,
      sourceKind: source.sourceKind,
      geographyDefault: source.geographyDefault,
      uploadedByUserId: String(liveAdmin.id),
      scope: 'platform',
    });
  };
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
