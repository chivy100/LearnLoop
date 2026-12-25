import { randomUUID } from 'node:crypto';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { parseOrgFeedbackSubmission } from './feedback-submission.schemas.js';
import { ACTIVE_COHORT_SQL } from './active-cohort.js';

function notFound() {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
}

function invalidRecipient() {
  return new AppError({ statusCode: 422, code: 'INVALID_FEEDBACK_RECIPIENT', message: 'The selected recipient is not available in this organization' });
}

function orgScope({ organization, user, membership, roles, organizationPublicId }) {
  return {
    user: user ? {
      id: user.id,
      status: user.status,
      tokenVersion: normalizeTokenVersionDecimal(user.token_version),
    } : null,
    orgScope: {
      requestedOrgId: organization?.id ?? null,
      organization: organization ? { id: organization.id, status: organization.status } : null,
      membership: membership ? {
        organizationId: membership.organization_id,
        userId: membership.user_id,
        status: membership.status,
        permissionVersion: normalizeTokenVersionDecimal(membership.permission_version),
        roles,
      } : null,
      organizationPublicId,
    },
  };
}

async function loadActorContext(exec, { actorUserId, organizationPublicId }) {
  const [organizations] = await exec.execute(
    'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
    [organizationPublicId],
  );
  const organization = organizations[0] ?? null;
  const [users] = await exec.execute(
    'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
    [actorUserId],
  );
  const user = users[0] ?? null;
  if (!organization) return orgScope({ organization: null, user, membership: null, roles: [], organizationPublicId });
  if (!user) return orgScope({ organization, user: null, membership: null, roles: [], organizationPublicId });

  const [memberships] = await exec.execute(
    `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    [organization.id, actorUserId],
  );
  const membership = memberships[0] ?? null;
  let roles = [];
  if (membership) {
    const [roleRows] = await exec.execute(
      "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC",
      [membership.id],
    );
    roles = roleRows.map((row) => row.role_code);
  }
  return orgScope({ organization, user, membership, roles, organizationPublicId });
}

async function lockAndReloadContext(exec, { actorUserId, organizationPublicId, initialContext, targetUserId }) {
  const organizationId = initialContext.orgScope?.requestedOrgId;
  const [organizations] = await exec.execute(
    'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE',
    [organizationId, organizationPublicId],
  );
  const organization = organizations[0] ?? null;
  if (!organization) return { ...orgScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }), recipient: null };

  const userIds = [...new Set([actorUserId, targetUserId].map(String))].sort((left, right) => {
    const a = BigInt(left);
    const b = BigInt(right);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const placeholders = userIds.map(() => '?').join(', ');
  const [users] = await exec.execute(
    `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
     FROM users WHERE id IN (${placeholders}) ORDER BY id ASC FOR SHARE`,
    userIds,
  );
  const userById = new Map(users.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;
  const recipient = userById.get(String(targetUserId)) ?? null;

  const [memberships] = await exec.execute(
    `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id IN (${placeholders})
     ORDER BY id ASC FOR SHARE`,
    [organization.id, ...userIds],
  );
  const membershipByUserId = new Map(memberships.map((row) => [String(row.user_id), row]));
  const actorMembership = membershipByUserId.get(String(actorUserId)) ?? null;
  const recipientMembership = membershipByUserId.get(String(targetUserId)) ?? null;
  const roleMembershipIds = [actorMembership?.id, recipientMembership?.id].filter((id) => id !== undefined && id !== null);
  const rolesByMembershipId = new Map();
  if (roleMembershipIds.length > 0) {
    const rolePlaceholders = roleMembershipIds.map(() => '?').join(', ');
    const [roleRows] = await exec.execute(
      `SELECT org_membership_id, role_code
       FROM membership_roles WHERE org_membership_id IN (${rolePlaceholders}) AND status = 'active'
       ORDER BY org_membership_id ASC, role_code ASC FOR SHARE`,
      roleMembershipIds,
    );
    for (const row of roleRows) {
      const membershipId = String(row.org_membership_id);
      const roles = rolesByMembershipId.get(membershipId) ?? [];
      roles.push(row.role_code);
      rolesByMembershipId.set(membershipId, roles);
    }
  }
  const actorRoles = actorMembership ? rolesByMembershipId.get(String(actorMembership.id)) ?? [] : [];
  const recipientRoles = recipientMembership ? rolesByMembershipId.get(String(recipientMembership.id)) ?? [] : [];
  const recipientCanHandleFeedback = recipientRoles.some((role) => ['instructor', 'mentor', 'org_admin'].includes(role));
  return {
    ...orgScope({ organization, user: actor, membership: actorMembership, roles: actorRoles, organizationPublicId }),
    // Feedback to oneself would let the sender answer and rate their own case.
    recipient: recipient && String(recipient.id) !== String(actor?.id) && recipientMembership?.status === 'active' && recipientCanHandleFeedback ? recipient : null,
  };
}

function monthBucketUtc(date) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** Atomic slice: Org-scoped individual feedback submission and sender linkage. */
export function createOrgFeedbackSubmissionService({ coordinator, senderRef, makeUuid = randomUUID, now = () => new Date() } = {}) {
  if (typeof senderRef !== 'function') throw new Error('createOrgFeedbackSubmissionService requires senderRef');
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createOrgFeedbackSubmissionService requires the shared authorization coordinator');
  }
  if (typeof makeUuid !== 'function' || typeof now !== 'function') {
    throw new TypeError('Feedback submission requires UUID and clock functions');
  }

  return Object.freeze({
    async submit({ authContext, organizationPublicId, payload, requestId }) {
      if (!authContext?.userId) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const dto = parseOrgFeedbackSubmission(payload);
      const feedbackPublicId = makeUuid();
      const caseRef = makeUuid();
      const timestamp = now();
      if (!(timestamp instanceof Date) || Number.isNaN(timestamp.getTime())) {
        throw new TypeError('Feedback submission clock must return a valid Date');
      }

      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadActorContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
        }),
        authzCriteria: {
          expectedTokenVersion: authContext.tokenVersion,
          requiredOrgRoles: ['learner'],
          isMutation: true,
        },
        resolveAuthorizedResources: async ({ tx }) => {
          const [rows] = await tx.execute(
            "SELECT id FROM users WHERE public_id = ? AND status = 'active' LIMIT 1",
            [dto.targetRecipientPublicId],
          );
          if (!rows[0]) return { targetUserId: null };
          return { targetUserId: rows[0].id };
        },
        lockAuthorizedResources: ({ tx, liveContext, authorizedResources }) => {
          if (authorizedResources?.targetUserId === null || authorizedResources?.targetUserId === undefined) {
            return { ...liveContext, recipient: null };
          }
          return lockAndReloadContext(tx, {
            actorUserId: authContext.userId,
            organizationPublicId,
            initialContext: liveContext,
            targetUserId: authorizedResources.targetUserId,
          });
        },
        action: async ({ tx, liveContext }) => {
          if (
            !liveContext.recipient
            || liveContext.recipient.status !== 'active'
            || liveContext.recipient.public_id !== dto.targetRecipientPublicId
          ) throw invalidRecipient();

          const [feedbackInsert] = await tx.execute(
            `INSERT INTO feedback_submissions
               (public_id, organization_id, cohort_id, study_group_id, target_recipient_user_id,
                audience_scope, topic, body, display_period_bucket, created_at, updated_at)
             VALUES (?, ?, ${ACTIVE_COHORT_SQL}, NULL, ?, ?, ?, ?, ?, UTC_DATE(), UTC_DATE())`,
            [
              feedbackPublicId,
              liveContext.orgScope.requestedOrgId,
              authContext.userId,
              liveContext.orgScope.requestedOrgId,
              liveContext.recipient.id,
              dto.audienceScope,
              dto.topic,
              dto.body,
              monthBucketUtc(timestamp),
            ],
          );
          await tx.execute(
            `INSERT INTO feedback_restricted_linkages (feedback_id, sender_user_id, linkage_status, created_at)
             VALUES (?, ?, 'active', UTC_TIMESTAMP(3))`,
            [feedbackInsert.insertId, authContext.userId],
          );
          await tx.execute(
            'INSERT INTO feedback_sender_refs (feedback_id, sender_ref) VALUES (?, ?)',
            [feedbackInsert.insertId, senderRef(authContext.userId)],
          );
          const [caseInsert] = await tx.execute(
            `INSERT INTO support_cases (case_ref, feedback_id, organization_id, assigned_handler_user_id, status, created_at, updated_at)
             VALUES (?, ?, ?, NULL, 'received', UTC_DATE(), UTC_DATE())`,
            [caseRef, feedbackInsert.insertId, liveContext.orgScope.requestedOrgId],
          );
          await tx.execute(
            `INSERT INTO case_status_history (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
             VALUES (?, NULL, 'received', NULL, 'learner', NULL, UTC_DATE())`,
            [caseInsert.insertId],
          );
          return {
            statusCode: 201,
            data: { caseRef, status: 'received' },
            auditOverrides: {
              targetType: 'support_case',
              targetRef: caseRef,
              outcome: 'success',
              reasonText: null,
              metadata: { audienceScope: dto.audienceScope },
            },
          };
        },
        auditEvent: {
          requestId: requestId ?? null,
          actionCode: 'SUPPORT_FEEDBACK_SUBMITTED',
          anonymousActor: true,
          targetType: 'support_case',
          targetRef: caseRef,
          outcome: 'success',
          reasonText: null,
          metadata: { audienceScope: dto.audienceScope },
        },
        retrySafe: true,
      });
    },
  });
}
