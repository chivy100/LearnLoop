import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { parseOrgFeedbackSubmission } from './feedback-submission.schemas.js';
import { createSupportRepository } from './support.repository.js';
import { chooseCohortId } from './cohort-choice.js';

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

function monthBucketUtc(date) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** Atomic slice: Org-scoped individual feedback submission and sender linkage. */
export function createOrgFeedbackSubmissionService({
  coordinator,
  senderRef,
  repository = createSupportRepository(),
  makeUuid = randomUUID,
  now = () => new Date(),
} = {}) {
  if (typeof senderRef !== 'function') throw new Error('createOrgFeedbackSubmissionService requires senderRef');
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createOrgFeedbackSubmissionService requires the shared authorization coordinator');
  }
  if (!repository || typeof repository.insertFeedbackSubmission !== 'function') {
    throw new Error('createOrgFeedbackSubmissionService requires a repository');
  }
  if (typeof makeUuid !== 'function' || typeof now !== 'function') {
    throw new TypeError('Feedback submission requires UUID and clock functions');
  }

  async function loadActorContext(tx, { actorUserId, organizationPublicId }) {
    const organization = await repository.findOrganizationByPublicId(tx, organizationPublicId);
    const user = await repository.findUserById(tx, actorUserId);
    if (!organization) return orgScope({ organization: null, user, membership: null, roles: [], organizationPublicId });
    if (!user) return orgScope({ organization, user: null, membership: null, roles: [], organizationPublicId });

    const membership = await repository.findOrgMembership(tx, organization.id, actorUserId);
    const roles = membership ? await repository.findActiveOrgRoles(tx, membership.id) : [];
    return orgScope({ organization, user, membership, roles, organizationPublicId });
  }

  async function lockAndReloadContext(tx, { actorUserId, organizationPublicId, initialContext, targetUserId }) {
    const organizationId = initialContext.orgScope?.requestedOrgId;
    const organization = await repository.findOrganizationByIdAndPublicIdForShare(tx, organizationId, organizationPublicId);
    if (!organization) return { ...orgScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }), recipient: null };

    const userIds = [...new Set([actorUserId, targetUserId].map(String))].sort((left, right) => {
      const a = BigInt(left);
      const b = BigInt(right);
      return a < b ? -1 : a > b ? 1 : 0;
    });
    const users = await repository.findUsersByIdsForShare(tx, userIds);
    const userById = new Map(users.map((row) => [String(row.id), row]));
    const actor = userById.get(String(actorUserId)) ?? null;
    const recipient = userById.get(String(targetUserId)) ?? null;

    const memberships = await repository.findOrgMembershipsByUserIdsForShare(tx, organization.id, userIds);
    const membershipByUserId = new Map(memberships.map((row) => [String(row.user_id), row]));
    const actorMembership = membershipByUserId.get(String(actorUserId)) ?? null;
    const recipientMembership = membershipByUserId.get(String(targetUserId)) ?? null;
    const roleMembershipIds = [actorMembership?.id, recipientMembership?.id].filter((id) => id !== undefined && id !== null);
    const rolesByMembershipId = new Map();
    if (roleMembershipIds.length > 0) {
      const roleRows = await repository.findActiveOrgRolesByMembershipIdsForShare(tx, roleMembershipIds);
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
          const targetUserId = await repository.findActiveUserIdByPublicId(tx, dto.targetRecipientPublicId);
          return { targetUserId };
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

          const cohorts = await repository.listLearningCohorts(tx, { userId: authContext.userId, organizationId: liveContext.orgScope.requestedOrgId });
          const feedbackId = await repository.insertFeedbackSubmission(tx, {
            publicId: feedbackPublicId,
            organizationId: liveContext.orgScope.requestedOrgId,
            cohortId: chooseCohortId(cohorts, dto.cohortId),
            targetRecipientUserId: liveContext.recipient.id,
            audienceScope: dto.audienceScope,
            topic: dto.topic,
            body: dto.body,
            displayPeriodBucket: monthBucketUtc(timestamp),
          });
          await repository.insertRestrictedLinkage(tx, { feedbackId, senderUserId: authContext.userId });
          await repository.insertSenderRef(tx, { feedbackId, senderRef: senderRef(authContext.userId) });
          const supportCaseId = await repository.insertSupportCase(tx, {
            caseRef,
            feedbackId,
            organizationId: liveContext.orgScope.requestedOrgId,
          });
          await repository.insertInitialCaseStatusHistory(tx, { supportCaseId });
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
