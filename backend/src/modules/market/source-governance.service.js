import { parseListQuery } from '../../shared/list-query.js';
import { randomBytes } from 'node:crypto';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import {
  isMarketSourceVettingComplete,
  marketSourceListQuerySchema,
  marketSourceMetadataSchema,
} from './source-governance.schemas.js';

const ALLOWED_TRANSITIONS = Object.freeze({
  candidate: new Set(['verified_active', 'hidden', 'archived', 'rejected']),
  verified_active: new Set(['hidden', 'archived']),
  hidden: new Set(['verified_active', 'archived']),
  archived: new Set(),
  rejected: new Set(),
});

function parseOrThrow(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw mapZodError(result.error);
  return result.data;
}

function domainError(statusCode, code, message) {
  return new AppError({ statusCode, code, message });
}

function auditDetails(source, event, nextStatus = source?.status) {
  return {
    actionCode: event,
    targetType: 'data_source',
    targetRef: String(source.id),
    metadata: { previousStatus: source.status, status: nextStatus },
  };
}

const SOURCE_LIST = Object.freeze({ search: ['name'], sorts: { createdAt: 'created_at', name: 'name', status: 'status' }, defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: false });

export function createMarketSourceGovernanceService({ repository, auditWriter, sourceKeyFactory = () => `src_${randomBytes(18).toString('base64url')}` } = {}) {
  if (!repository || typeof repository.withPlatformAdmin !== 'function' || typeof auditWriter?.record !== 'function') {
    throw new Error('Market source governance requires repository and transactional AuditWriter');
  }

  // Activation publishes the source, so it takes someone other than the author of its sheet.
  // Sources loaded by the installer have no audit entry; their creator counts as the author.
  async function forActor(tx, source, actorUserId) {
    const authorId = (await repository.findLastAuthorId(tx, source.id)) ?? source.createdByUserId;
    return Object.freeze({ ...source, needsAnotherAdminToActivate: String(authorId) === String(actorUserId) });
  }

  return Object.freeze({
    async list({ authContext, query = {}, requestId } = {}) {
      const { q, sortBy, sortOrder, offset, ...rest } = query;
      const search = parseListQuery({ q, sortBy, sortOrder, offset, ...(q || sortBy || sortOrder ? { limit: rest.limit } : {}) }, SOURCE_LIST);
      const normalizedQuery = parseOrThrow(marketSourceListQuerySchema, rest);
      return repository.withPlatformAdmin(authContext?.userId, async (tx) => {
        if (search) {
          const found = await repository.search(tx, search, normalizedQuery.status ?? null);
          return { data: found.items, nextAfter: null, offsetPagination: found.pagination };
        }
        const candidates = await repository.list(tx, {
          ...normalizedQuery,
          limit: normalizedQuery.limit + 1,
        });
        const hasMore = candidates.length > normalizedQuery.limit;
        const data = hasMore ? candidates.slice(0, normalizedQuery.limit) : candidates;
        return { data, nextAfter: hasMore ? data.at(-1).id : null };
      }, { retrySafe: true });
    },
    async get({ authContext, sourceId } = {}) {
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorUserId) => {
        const source = await repository.findById(tx, sourceId);
        if (!source) throw domainError(404, 'RESOURCE_NOT_FOUND', 'Market data source not found');
        return forActor(tx, source, actorUserId);
      }, { retrySafe: true });
    },
    async create({ authContext, payload, requestId } = {}) {
      const metadata = parseOrThrow(marketSourceMetadataSchema, payload);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorUserId) => {
        const sourceKey = sourceKeyFactory();
        const sourceId = await repository.insert(tx, { sourceKey, metadata, actorUserId });
        const source = await repository.findById(tx, sourceId);
        await auditWriter.record({
          tx, requestId, actorUserId, ...auditDetails(source, 'MARKET_SOURCE_CREATED', 'candidate'),
        });
        return forActor(tx, source, actorUserId);
      });
    },
    async update({ authContext, sourceId, payload, requestId } = {}) {
      const metadata = parseOrThrow(marketSourceMetadataSchema, payload);
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorUserId) => {
        const current = await repository.findById(tx, sourceId, { forUpdate: true });
        if (!current) throw domainError(404, 'RESOURCE_NOT_FOUND', 'Market data source not found');
        if (['archived', 'rejected'].includes(current.status)) {
          throw domainError(409, 'MARKET_SOURCE_TERMINAL', 'Archived or rejected sources cannot be edited');
        }
        if (current.status === 'verified_active') {
          throw domainError(409, 'ACTIVE_SOURCE_MUST_BE_HIDDEN', 'Hide the source before changing its vetting or provenance metadata');
        }
        await repository.updateMetadata(tx, sourceId, metadata);
        const updated = await repository.findById(tx, sourceId);
        await auditWriter.record({
          tx,
          requestId,
          actorUserId,
          actionCode: 'MARKET_SOURCE_UPDATED',
          targetType: 'data_source',
          targetRef: String(updated.id),
          metadata: { status: updated.status },
        });
        return forActor(tx, updated, actorUserId);
      });
    },
    async transition({ authContext, sourceId, status, requestId } = {}) {
      const targetStatus = status;
      if (!Object.hasOwn(ALLOWED_TRANSITIONS, targetStatus)) {
        throw domainError(422, 'VALIDATION_ERROR', 'Market source status is invalid');
      }
      return repository.withPlatformAdmin(authContext?.userId, async (tx, actorUserId) => {
        const current = await repository.findById(tx, sourceId, { forUpdate: true });
        if (!current) throw domainError(404, 'RESOURCE_NOT_FOUND', 'Market data source not found');
        if (!ALLOWED_TRANSITIONS[current.status]?.has(targetStatus)) {
          throw domainError(409, 'INVALID_MARKET_SOURCE_TRANSITION', 'Market source status transition is not allowed');
        }
        if (targetStatus === 'verified_active' && !isMarketSourceVettingComplete(current)) {
          throw domainError(422, 'SOURCE_VETTING_INCOMPLETE', 'All nine source criteria and legal evidence must pass before activation');
        }
        if (targetStatus === 'verified_active' && (await forActor(tx, current, actorUserId)).needsAnotherAdminToActivate) {
          throw domainError(403, 'SOURCE_SECOND_ADMIN_REQUIRED', 'Another Platform Admin must activate a source you created or last edited');
        }
        if (targetStatus === 'rejected'
          && !current.rubric?.some((item) => item.criterion === 'tos_legal' && item.result === 'fail')) {
          throw domainError(422, 'SOURCE_REJECTION_REQUIRES_LEGAL_FINDING', 'Reject status requires a recorded ToS or legal failure');
        }
        await repository.transition(tx, sourceId, { status: targetStatus, actorUserId });
        const updated = await repository.findById(tx, sourceId);
        await auditWriter.record({ tx, requestId, actorUserId, ...auditDetails(current, 'MARKET_SOURCE_STATUS_CHANGED', targetStatus) });
        return forActor(tx, updated, actorUserId);
      });
    },
  });
}
