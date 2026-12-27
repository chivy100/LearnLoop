import { createHash } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import {
  parseCaseRef,
  parseDeclineBody,
  parseExceptionalAccessBody,
} from './exceptional-access.schemas.js';
import { createSupportRepository } from './support.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

const PLATFORM_ADMIN_ROLES = Object.freeze(['platform_admin']);

function sha256Hex(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

const ACTION_CODE = 'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS';
// Rejected attempts per administrator inside the window before further ones are refused.
const REJECTION_LIMIT = 5;
const REJECTION_WINDOW_MINUTES = 15;

const GATE_REJECTIONS = Object.freeze({
  already_used: [409, 'APPROVAL_REF_ALREADY_USED', 'Approval reference has already been used'],
  context_mismatch: [403, 'APPROVAL_REF_CONTEXT_MISMATCH', 'Approval reference does not match the requested case or actor context'],
  actor_denied: [403, 'FORBIDDEN', 'You do not have permission to perform this action'],
  reason_invalid: [422, 'VALIDATION_ERROR', 'Reason is too short'],
  revoked: [422, 'APPROVAL_REF_INVALID_OR_EXPIRED', 'Approval reference is invalid or expired'],
  expired: [422, 'APPROVAL_REF_INVALID_OR_EXPIRED', 'Approval reference is invalid or expired'],
  invalid_or_expired: [422, 'APPROVAL_REF_INVALID_OR_EXPIRED', 'Approval reference is invalid or expired'],
});

/**
 * Create the Exceptional Identity Access service.
 *
 * `identityGate.reveal(...)` is the only source of a sender's identity (see
 * `./mysql-identity-gate.js`); without it the request fails closed with 503.
 * Accepted and refused attempts inside the gate are audited by the gate itself; this
 * service audits the ones it refuses before reaching it.
 */
export function createExceptionalAccessService({
  coordinator,
  identityGate = null,
  dbGateway = null,
  auditWriter = null,
  logger = null,
  repository = createSupportRepository(),
  notifier = createNotificationWriter(),
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createExceptionalAccessService requires the shared authorization coordinator');
  }
  if (!repository || typeof repository.countRecentRejections !== 'function') {
    throw new Error('createExceptionalAccessService requires a repository');
  }

  async function loadPlatformAdminContext(tx, authContext, { lock = false } = {}) {
    const user = await repository.findUserById(tx, authContext.userId, { lock, limit: !lock });
    if (!user) {
      return { user: null, orgScope: null };
    }
    const platformRoles = await repository.findActivePlatformRoles(tx, authContext.userId, { lock });
    return {
      user: {
        id: user.id,
        status: user.status,
        tokenVersion: normalizeTokenVersionDecimal(user.token_version),
        platformRoles,
      },
      orgScope: null,
    };
  }

  function platformAdminTxConfig(authContext) {
    return {
      loadContext: (tx) => loadPlatformAdminContext(tx, authContext, { lock: false }),
      lockAuthorizedResources: ({ tx }) => loadPlatformAdminContext(tx, authContext, { lock: true }),
      authzCriteria: {
        expectedTokenVersion: authContext.tokenVersion,
        requiredPlatformRoles: PLATFORM_ADMIN_ROLES,
        isMutation: true,
      },
    };
  }

  async function recentRejections(actorUserId) {
    if (!dbGateway) return 0;
    return dbGateway.withConnection((connection) => repository.countRecentRejections(connection, {
      actorUserId,
      actionCode: ACTION_CODE,
      windowMinutes: REJECTION_WINDOW_MINUTES,
    }));
  }

  // A refusal stays a refusal when its audit row cannot be written; the failure is logged.
  async function recordRejection({ authContext, caseRef, requestId, error }) {
    if (!dbGateway || !auditWriter) return;
    try {
      // One row past the limit marks that it was reached; nothing more is written.
      if (await recentRejections(authContext.userId) > REJECTION_LIMIT) return;
      await dbGateway.withTransaction(async (tx) => auditWriter.record({
        tx,
        requestId,
        actorUserId: authContext.userId,
        organizationId: await repository.findCaseOrganizationIdByRef(tx, caseRef),
        actionCode: ACTION_CODE,
        targetType: 'support_case',
        targetRef: caseRef,
        outcome: error instanceof AppError && error.statusCode < 500 ? 'denied' : 'failed',
        metadata: { reasonCode: error instanceof AppError ? error.code : 'INTERNAL_ERROR' },
      }));
    } catch {
      logger?.error?.('Rejected identity access could not be audited', { incidentCode: 'SUPPORT_REJECTION_AUDIT_FAILED' });
    }
  }

  // Tells whoever asked that the access has happened. The access itself is already committed and audited.
  async function tellRequesters(waiting, caseRef, actorUserId) {
    if (!dbGateway || waiting.length === 0) return;
    try {
      await dbGateway.withTransaction(async (tx) => {
        for (const item of waiting) {
          await notifier.notify(tx, {
            event: 'SUPPORT_IDENTITY_REQUEST_CLOSED', to: item.userId, actorUserId,
            organizationId: item.organizationId, params: { caseRef, status: 'completed' },
          });
        }
      });
    } catch {
      logger?.error?.('The requester could not be told about an identity access', { incidentCode: 'SUPPORT_REQUEST_NOTICE_FAILED' });
    }
  }

  return Object.freeze({
    async accessIdentity({ authContext, caseRef: rawCaseRef, body, requestId = null }) {
      let caseRef = 'invalid';
      try {
        caseRef = parseCaseRef(rawCaseRef);
        const dto = parseExceptionalAccessBody(body);
        const approvalRefSha256 = sha256Hex(dto.approvalRef);

        if (await recentRejections(authContext.userId) >= REJECTION_LIMIT) {
          throw new AppError({
            statusCode: 429,
            code: 'RATE_LIMITED',
            message: 'Too many refused attempts. Try again later.',
          });
        }

        let waiting = [];
        await coordinator.runAuthorizedTransaction({
          ...platformAdminTxConfig(authContext),
          action: async ({ tx, liveContext }) => {
            if (!identityGate) {
              throw new AppError({
                statusCode: 503,
                code: 'APPROVAL_STORE_NOT_CONFIGURED',
                message: 'Exceptional access approval verification store is not configured',
              });
            }
            await verifyTransactionalPasswordStepUp({
              tx,
              userId: liveContext.user.id,
              password: dto.currentPassword,
            });
            const caseId = await repository.findCaseIdByRef(tx, caseRef);
            if (!caseId) {
              throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Support case not found' });
            }
            waiting = await repository.listPendingIdentityRequesters(tx, caseRef);
            return null;
          },
          retrySafe: false,
        });

        const row = await identityGate.reveal({
          approvalRefSha256,
          caseRef,
          actorUserId: authContext.userId,
          reason: dto.reason,
          requestId: requestId ?? null,
        });
        if (row.status_code !== 'consumed') {
          const [statusCode, code, message] = GATE_REJECTIONS[row.status_code] ?? GATE_REJECTIONS.invalid_or_expired;
          const rejection = new AppError({ statusCode, code, message });
          rejection.alreadyAudited = true;
          throw rejection;
        }

        await tellRequesters(waiting, caseRef, authContext.userId);

        const linkageStatus = row.linkage_status === 'active' && row.public_id ? 'active' : 'unlinked';
        return {
          statusCode: 200,
          data: {
            caseRef,
            linkageStatus,
            sender: linkageStatus === 'active'
              ? Object.freeze({
                publicId: row.public_id,
                displayName: row.display_name,
                email: row.email_display,
                status: row.user_status,
              })
              : null,
          },
        };
      } catch (error) {
        if (!error?.alreadyAudited) await recordRejection({ authContext, caseRef, requestId, error });
        throw error;
      }
    },

    /** Requests made by staff from a case. Platform Admins only; no feedback text is included. */
    async listRequests({ authContext }) {
      const config = platformAdminTxConfig(authContext);
      return coordinator.runAuthorizedTransaction({
        ...config,
        authzCriteria: { ...config.authzCriteria, isMutation: false },
        // The administrator's own public id goes into the command the independent approver runs.
        action: async ({ tx }) => ({
          statusCode: 200,
          data: {
            executorPublicId: (await repository.findUserPublicIdById(tx, authContext.userId))?.public_id ?? null,
            items: await repository.listIdentityRequests(tx),
          },
        }),
        auditEvent: null,
      });
    },

    async declineRequest({ authContext, identityRequestId, body, requestId = null }) {
      if (typeof identityRequestId !== 'string' || !/^[1-9]\d{0,19}$/u.test(identityRequestId)) {
        throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Request not found' });
      }
      const { reason } = parseDeclineBody(body);
      return coordinator.runAuthorizedTransaction({
        ...platformAdminTxConfig(authContext),
        action: async ({ tx, liveContext }) => {
          const item = await repository.lockIdentityRequest(tx, identityRequestId);
          if (!item) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Request not found' });
          if (item.status !== 'pending') throw new AppError({ statusCode: 409, code: 'INVALID_STATE_TRANSITION', message: 'This request has already been answered' });
          await repository.declineIdentityRequest(tx, { requestId: item.id, userId: liveContext.user.id, reasonText: reason });
          await notifier.notify(tx, {
            event: 'SUPPORT_IDENTITY_REQUEST_CLOSED', to: item.requestedByUserId, actorUserId: liveContext.user.id,
            organizationId: item.organizationId, params: { caseRef: item.caseRef, status: 'declined' },
          });
          return {
            statusCode: 200,
            data: { id: identityRequestId, status: 'declined' },
            auditOverrides: { organizationId: item.organizationId, targetType: 'support_case', targetRef: item.caseRef, outcome: 'success', reasonText: null, metadata: {} },
          };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'SUPPORT_IDENTITY_REQUEST_DECLINED', targetType: 'support_case', outcome: 'success', metadata: {} },
        retrySafe: false,
      });
    },
  });
}
