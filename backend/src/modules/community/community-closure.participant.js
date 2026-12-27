import { AppError } from '../../shared/errors/app-error.js';
import { createGroupSuccession } from './group-succession.js';

export const COMMUNITY_CLOSURE_PARTICIPANT_NAME = 'ep06-community-closure';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_REGEX = /^[1-9]\d{0,19}$/u;
const ALLOWED_CLOSURE_SOURCES = new Set(['platform_admin', 'self_delete']);
const AUDIT_CODES = Object.freeze({
  archived: 'COMMUNITY_GROUP_ARCHIVED_ON_OWNER_CLOSURE',
  transferred: 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED_ON_CLOSURE',
});

function validationError(field, message) {
  return new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message,
    details: [{ field, issue: 'VALIDATION_ERROR', message }],
  });
}

function assertClosureInput(closure) {
  if (!closure || typeof closure !== 'object' || Array.isArray(closure)) {
    throw validationError('closure', 'Account closure context object is required');
  }
  if (typeof closure.eventId !== 'string' || !UUID_REGEX.test(closure.eventId)) {
    throw validationError('closure.eventId', 'Account closure eventId must be a valid UUID');
  }
  if (typeof closure.userId !== 'string' || !POSITIVE_INT_REGEX.test(closure.userId)) {
    throw validationError('closure.userId', 'Account closure userId must be a positive integer string');
  }
  if (typeof closure.source !== 'string' || !ALLOWED_CLOSURE_SOURCES.has(closure.source)) {
    throw validationError('closure.source', 'Account closure source must be platform_admin or self_delete');
  }
}

/**
 * Create the Community account closure participant implementing the Identity contract.
 * Someone closing their own account hands their groups over first; a Platform Admin names the new owners.
 */
export function createCommunityClosureParticipant(dependencies = {}) {
  const endGroupMemberships = createGroupSuccession(dependencies);

  return Object.freeze({
    name: COMMUNITY_CLOSURE_PARTICIPANT_NAME,

    async execute({ tx, closure, actorUserId = null } = {}) {
      if (!tx || typeof tx.execute !== 'function') {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Community closure participant requires an active transactional executor',
        });
      }
      assertClosureInput(closure);
      return endGroupMemberships({
        tx,
        userId: closure.userId,
        successors: closure.communityOwnerSuccessors,
        canName: closure.source === 'platform_admin',
        actorUserId,
        requestId: closure.eventId,
        cause: { closureSource: closure.source },
        auditCodes: AUDIT_CODES,
      });
    },
  });
}
