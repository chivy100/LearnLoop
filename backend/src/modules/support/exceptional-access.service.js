import { createHash } from 'node:crypto';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import {
  AUDIENCE_RANK,
  parseAudienceNarrowingBody,
  parseCaseRef,
  parseExceptionalAccessBody,
} from './exceptional-access.schemas.js';

const PLATFORM_ADMIN_ROLES = Object.freeze(['platform_admin']);

function sha256Hex(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

async function loadPlatformAdminContext(tx, authContext, { lock = false } = {}) {
  const lockSuffix = lock ? ' FOR SHARE' : '';
  const limitClause = lock ? '' : ' LIMIT 1';
  const [users] = await tx.execute(
    `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?${limitClause}${lockSuffix}`,
    [authContext.userId],
  );
  const user = users[0] ?? null;
  if (!user) {
    return { user: null, orgScope: null };
  }
  const [roleRows] = await tx.execute(
    `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC${lockSuffix}`,
    [authContext.userId],
  );
  return {
    user: {
      id: user.id,
      status: user.status,
      tokenVersion: normalizeTokenVersionDecimal(user.token_version),
      platformRoles: roleRows.map((row) => row.role_code),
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
 * Create Exceptional Identity Access & Audience Narrowing service.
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
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createExceptionalAccessService requires the shared authorization coordinator');
  }

  async function recentRejections(actorUserId) {
    if (!dbGateway) return 0;
    const [rows] = await dbGateway.withConnection((connection) => connection.execute(
      `SELECT COUNT(*) AS total FROM audit_logs
       WHERE actor_user_id = ? AND action_code = ? AND outcome <> 'success'
         AND created_at >= UTC_TIMESTAMP(3) - INTERVAL ${REJECTION_WINDOW_MINUTES} MINUTE`,
      [actorUserId, ACTION_CODE],
    ));
    return Number(rows?.[0]?.total ?? 0);
  }

  // A refusal stays a refusal when its audit row cannot be written; the failure is logged.
  async function recordRejection({ authContext, caseRef, requestId, error }) {
    if (!dbGateway || !auditWriter) return;
    try {
      // One row past the limit marks that it was reached; nothing more is written.
      if (await recentRejections(authContext.userId) > REJECTION_LIMIT) return;
      await dbGateway.withTransaction((tx) => auditWriter.record({
        tx,
        requestId,
        actorUserId: authContext.userId,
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
            const [caseRows] = await tx.execute('SELECT id FROM support_cases WHERE case_ref = ?', [caseRef]);
            if (!caseRows[0]) {
              throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Support case not found' });
            }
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

    async narrowAudience({ authContext, caseRef: rawCaseRef, body, requestId = null }) {
      const caseRef = parseCaseRef(rawCaseRef);
      const dto = parseAudienceNarrowingBody(body);

      return coordinator.runAuthorizedTransaction({
        ...platformAdminTxConfig(authContext),
        action: async ({ tx, liveContext }) => {
          await verifyTransactionalPasswordStepUp({
            tx,
            userId: liveContext.user.id,
            password: dto.currentPassword,
          });

          const [caseRows] = await tx.execute(
            `SELECT sc.id, sc.case_ref, sc.feedback_id, sc.organization_id,
                    fs.audience_scope, fs.target_recipient_user_id
             FROM support_cases sc
             JOIN feedback_submissions fs ON fs.id = sc.feedback_id
             WHERE sc.case_ref = ?
             FOR UPDATE`,
            [caseRef],
          );
          const supportCase = caseRows[0] ?? null;
          if (!supportCase) {
            throw new AppError({
              statusCode: 404,
              code: 'RESOURCE_NOT_FOUND',
              message: 'Support case not found',
            });
          }

          const currentAudience = supportCase.audience_scope;
          const currentRank = AUDIENCE_RANK[currentAudience];
          const targetRank = AUDIENCE_RANK[dto.targetAudience];
          if (currentRank === undefined) {
            throw new AppError({
              statusCode: 500,
              code: 'INTERNAL_ERROR',
              message: 'Support case has an unsupported audience scope',
            });
          }

          if (targetRank < currentRank) {
            throw new AppError({
              statusCode: 403,
              code: 'AUDIENCE_WIDENING_FORBIDDEN',
              message: 'Audience scope cannot be widened',
            });
          }

          if (targetRank === currentRank) {
            throw new AppError({
              statusCode: 409,
              code: 'INVALID_STATE_TRANSITION',
              message: 'Support case already has the requested audience scope',
            });
          }

          if (currentAudience === 'public_in_group' && supportCase.target_recipient_user_id == null) {
            throw new AppError({
              statusCode: 409,
              code: 'AUDIENCE_NARROWING_REQUIRES_RECIPIENT',
              message: 'Narrowing from public_in_group requires an assigned target recipient',
            });
          }

          await tx.execute(
            'UPDATE feedback_submissions SET audience_scope = ? WHERE id = ?',
            [dto.targetAudience, supportCase.feedback_id],
          );

          return {
            statusCode: 200,
            data: {
              caseRef: supportCase.case_ref,
              previousAudience: currentAudience,
              audienceScope: dto.targetAudience,
            },
            auditOverrides: {
              actionCode: 'SUPPORT_AUDIENCE_NARROWED',
              targetType: 'support_case',
              targetRef: supportCase.case_ref,
              outcome: 'success',
              reasonText: null,
              metadata: {
                action: 'audience_narrowed',
                fromAudience: currentAudience,
                toAudience: dto.targetAudience,
              },
            },
          };
        },
        auditEvent: {
          requestId: requestId ?? null,
          actionCode: 'SUPPORT_AUDIENCE_NARROWED',
          targetType: 'support_case',
          targetRef: caseRef,
          outcome: 'success',
          reasonText: null,
          metadata: {
            action: 'audience_narrowed',
            toAudience: dto.targetAudience,
          },
        },
        retrySafe: false,
      });
    },
  });
}
