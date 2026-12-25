import { AppError } from '../../http/error-envelope.js';

export const COMMUNITY_CLOSURE_PARTICIPANT_NAME = 'ep06-community-closure';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT_REGEX = /^[1-9]\d{0,19}$/u;
const ALLOWED_CLOSURE_SOURCES = new Set(['platform_admin', 'self_delete']);

function invalidSuccessorError(message, groupPublicId = null) {
  const fullMessage = groupPublicId ? `${message} (groupPublicId: ${groupPublicId})` : message;
  return new AppError({
    statusCode: 422,
    code: 'INVALID_GROUP_OWNER_SUCCESSOR',
    message: fullMessage,
    details: [
      {
        field: 'communityOwnerSuccessors',
        issue: 'INVALID_GROUP_OWNER_SUCCESSOR',
        message: fullMessage,
      },
    ],
  });
}

function successorRequiredError(groupPublicId) {
  const message = `An eligible successor must be designated by a platform admin before closing the sole group owner account (groupPublicId: ${groupPublicId})`;
  return new AppError({
    statusCode: 409,
    code: 'GROUP_OWNER_SUCCESSOR_REQUIRED',
    message,
    details: [
      {
        field: 'communityOwnerSuccessors',
        issue: 'GROUP_OWNER_SUCCESSOR_REQUIRED',
        message,
      },
    ],
  });
}

function validationError(field, message) {
  return new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message,
    details: [{ field, issue: 'VALIDATION_ERROR', message }],
  });
}

function normalizeUuid(value) {
  if (typeof value !== 'string' || !UUID_REGEX.test(value)) {
    return null;
  }
  return value.toLowerCase();
}

function parseClosureInput(closure) {
  if (!closure || typeof closure !== 'object' || Array.isArray(closure)) {
    throw validationError('closure', 'Account closure context object is required');
  }

  const eventId = normalizeUuid(closure.eventId);
  if (!eventId) {
    throw validationError('closure.eventId', 'Account closure eventId must be a valid UUID');
  }

  if (typeof closure.userId !== 'string' || !POSITIVE_INT_REGEX.test(closure.userId)) {
    throw validationError('closure.userId', 'Account closure userId must be a positive integer string');
  }

  if (typeof closure.source !== 'string' || !ALLOWED_CLOSURE_SOURCES.has(closure.source)) {
    throw validationError('closure.source', 'Account closure source must be platform_admin or self_delete');
  }

  const rawSuccessors = closure.communityOwnerSuccessors === undefined ? [] : closure.communityOwnerSuccessors;
  if (!Array.isArray(rawSuccessors)) {
    throw invalidSuccessorError('communityOwnerSuccessors must be an array');
  }

  const successorMap = new Map();
  for (const entry of rawSuccessors) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw invalidSuccessorError('Each group owner successor entry must be an object');
    }

    const normalizedGroupPublicId = normalizeUuid(entry.groupPublicId);
    if (!normalizedGroupPublicId) {
      throw invalidSuccessorError('groupPublicId must be a valid UUID');
    }

    const normalizedSuccessorUserPublicId = normalizeUuid(entry.successorUserPublicId);
    if (!normalizedSuccessorUserPublicId) {
      throw invalidSuccessorError('successorUserPublicId must be a valid UUID', entry.groupPublicId);
    }

    if (successorMap.has(normalizedGroupPublicId)) {
      throw invalidSuccessorError('Duplicate group owner successor entry for study group', entry.groupPublicId);
    }

    successorMap.set(normalizedGroupPublicId, {
      groupPublicId: entry.groupPublicId,
      normalizedGroupPublicId,
      successorUserPublicId: normalizedSuccessorUserPublicId,
      consumed: false,
    });
  }

  return {
    eventId: closure.eventId,
    userId: closure.userId,
    source: closure.source,
    successorMap,
  };
}

function isMemberEligible(member, visibility) {
  if (member.membership_status !== 'active') return false;
  if (member.user_status !== 'active') return false;
  if (member.email_verified_at === null || member.email_verified_at === undefined) return false;
  if (visibility === 'org_restricted') {
    return member.org_membership_status === 'active' && member.organization_status === 'approved' && Number(member.has_internal_org_role ?? 1) === 1;
  }
  return true;
}

/**
 * Create the Community account closure participant implementing the Identity contract.
 * Executes strictly within the caller-owned transaction (`tx`) and preserves community_posts,
 * post_comments, content_reports, and moderation_actions untouched.
 */
export function createCommunityClosureParticipant({ auditWriter = null } = {}) {
  if (auditWriter !== null && (typeof auditWriter !== 'object' || typeof auditWriter.record !== 'function')) {
    throw new TypeError('Community closure participant auditWriter must provide a record() function');
  }

  return Object.freeze({
    name: COMMUNITY_CLOSURE_PARTICIPANT_NAME,

    async execute({ tx, closure, actorUserId = null, actionResult: _actionResult = null } = {}) {
      if (!tx || typeof tx.execute !== 'function') {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Community closure participant requires an active transactional executor',
        });
      }

      const parsed = parseClosureInput(closure);
      const { successorMap } = parsed;

      // 1. Lock all pending/active group memberships of the closing user in deterministic sg.id ASC order.
      const [userMemberships] = await tx.execute(
        `SELECT gm.id AS membership_id,
                gm.study_group_id,
                gm.user_id,
                gm.role_code,
                gm.status AS membership_status,
                sg.public_id AS group_public_id,
                sg.visibility,
                sg.organization_id,
                sg.status AS group_status
         FROM group_memberships gm
         JOIN study_groups sg ON sg.id = gm.study_group_id
         WHERE gm.user_id = ?
           AND gm.status IN ('pending', 'active')
         ORDER BY sg.id ASC
         FOR UPDATE`,
        [parsed.userId],
      );

      const archivedGroups = [];
      const transferredGroups = [];
      const removedMemberships = [];

      // 2. Process each locked study group in ascending sg.id order.
      for (const row of userMemberships) {
        const groupPublicId = String(row.group_public_id);
        const normalizedGroupPublicId = groupPublicId.toLowerCase();
        const isActiveGroupOwner =
          row.membership_status === 'active' &&
          row.role_code === 'group_owner' &&
          row.group_status === 'active';

        if (!isActiveGroupOwner) {
          await tx.execute(
            `UPDATE group_memberships
             SET status = 'removed', role_code = 'member', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
            [row.membership_id],
          );
          removedMemberships.push(groupPublicId);
          continue;
        }

        // Lock all active memberships of this group in deterministic gm.user_id ASC order.
        const [activeMembers] = await tx.execute(
          `SELECT gm.id AS membership_id,
                  gm.user_id,
                  gm.role_code,
                  gm.status AS membership_status,
                  u.public_id AS user_public_id,
                  u.status AS user_status,
                  u.email_verified_at,
                  om.status AS org_membership_status,
                  EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active'
                    AND mr.role_code IN ('learner', 'instructor', 'mentor', 'org_admin')) AS has_internal_org_role,
                  o.status AS organization_status
           FROM group_memberships gm
           JOIN study_groups sg ON sg.id = gm.study_group_id
           JOIN users u ON u.id = gm.user_id
           LEFT JOIN org_memberships om ON om.organization_id = sg.organization_id AND om.user_id = gm.user_id
           LEFT JOIN organizations o ON o.id = sg.organization_id
           WHERE gm.study_group_id = ?
             AND gm.status = 'active'
           ORDER BY gm.user_id ASC
           FOR UPDATE`,
          [row.study_group_id],
        );

        const hasEligibleCoOwner = activeMembers.some(
          (member) =>
            String(member.user_id) !== parsed.userId &&
            member.role_code === 'group_owner' &&
            isMemberEligible(member, row.visibility),
        );

        if (hasEligibleCoOwner) {
          await tx.execute(
            `UPDATE group_memberships
             SET status = 'removed', role_code = 'member', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
            [row.membership_id],
          );
          removedMemberships.push(groupPublicId);
          continue;
        }

        const eligibleMembers = activeMembers.filter(
          (member) =>
            String(member.user_id) !== parsed.userId &&
            (member.role_code === 'member' || member.role_code === 'group_moderator') &&
            isMemberEligible(member, row.visibility),
        );

        if (eligibleMembers.length === 0) {
          if (successorMap.has(normalizedGroupPublicId)) {
            throw invalidSuccessorError(
              'Designated successor is ineligible because this study group has no eligible active members',
              groupPublicId,
            );
          }

          await tx.execute(
            `UPDATE study_groups
             SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
            [row.study_group_id],
          );
          await tx.execute(
            `UPDATE group_memberships
             SET status = 'removed', role_code = 'member', updated_at = UTC_TIMESTAMP(3)
             WHERE id = ?`,
            [row.membership_id],
          );

          if (auditWriter) {
            await auditWriter.record({
              tx,
              requestId: parsed.eventId,
              actorUserId: actorUserId ?? null,
              organizationId: row.organization_id ?? null,
              actionCode: 'COMMUNITY_GROUP_ARCHIVED_ON_OWNER_CLOSURE',
              targetType: 'study_group',
              targetRef: groupPublicId,
              outcome: 'success',
              reasonText: null,
              metadata: {
                closureSource: parsed.source,
                resultingStatus: 'archived',
              },
            });
          }

          archivedGroups.push(groupPublicId);
          removedMemberships.push(groupPublicId);
          continue;
        }

        const successorEntry = successorMap.get(normalizedGroupPublicId);
        if (parsed.source !== 'platform_admin' || !successorEntry) {
          throw successorRequiredError(groupPublicId);
        }

        const successor = eligibleMembers.find(
          (member) => String(member.user_public_id).toLowerCase() === successorEntry.successorUserPublicId,
        );
        if (!successor) {
          throw invalidSuccessorError(
            'Designated successor is not an eligible active member of this study group',
            groupPublicId,
          );
        }

        successorEntry.consumed = true;

        await tx.execute(
          `UPDATE group_memberships
           SET role_code = 'group_owner', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ?`,
          [successor.membership_id],
        );
        await tx.execute(
          `UPDATE group_memberships
           SET status = 'removed', role_code = 'member', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ?`,
          [row.membership_id],
        );

        if (auditWriter) {
          await auditWriter.record({
            tx,
            requestId: parsed.eventId,
            actorUserId: actorUserId ?? null,
            organizationId: row.organization_id ?? null,
            actionCode: 'COMMUNITY_GROUP_OWNERSHIP_TRANSFERRED_ON_CLOSURE',
            targetType: 'study_group',
            targetRef: groupPublicId,
            outcome: 'success',
            reasonText: null,
            metadata: {
              closureSource: parsed.source,
              previousRoleCode: successor.role_code,
              successorUserPublicId: String(successor.user_public_id),
            },
          });
        }

        transferredGroups.push(
          Object.freeze({
            groupPublicId,
            successorUserPublicId: String(successor.user_public_id),
          }),
        );
        removedMemberships.push(groupPublicId);
      }

      // 3. Reject any unconsumed successor entries (unknown, archived, co-owned, or non-sole-owned groups).
      for (const entry of successorMap.values()) {
        if (!entry.consumed) {
          throw invalidSuccessorError(
            'Designated successor targets a study group not sole-owned by the closing account',
            entry.groupPublicId,
          );
        }
      }

      // 4. zero UPDATE/DELETE on community_posts, post_comments, content_reports, moderation_actions.
      return Object.freeze({
        archivedGroups: Object.freeze(archivedGroups),
        transferredGroups: Object.freeze(transferredGroups),
        removedMemberships: Object.freeze(removedMemberships),
      });
    },
  });
}
