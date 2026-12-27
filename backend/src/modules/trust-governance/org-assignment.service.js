import { parseListQuery } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createGroupSuccession, rescueOwnerlessGroup } from '../community/group-succession.js';
import { createCommunityRepository } from '../community/community.repository.js';
import { listOwnerlessChoices, listSuccessorChoices } from './group-successors.js';
import { assertOrgAdminAssignableRoles, hasInternalOrgRole } from './permission-policy.js';
import { assertNotOwnAppointer, assertOrgRoleSet } from './role-policy.js';
import { groupOwnerBodySchema, parseOrgDirectAssignmentBody, parseOrgMembershipRevocationBody, parseOrgMembershipRolesUpdateBody, parseOrgShareBody, parsePlatformSchema } from './org-assignment.schemas.js';
import { revokeAllShares } from './share-grants.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

const defaultRepository = createTrustGovernanceRepository();
const defaultSuccession = createGroupSuccession();

function notFound() {
  return new AppError({
    statusCode: 404,
    code: 'RESOURCE_NOT_FOUND',
    message: 'Organization member is not eligible for assignment',
  });
}

function duplicateAssignment() {
  return new AppError({
    statusCode: 409,
    code: 'DUPLICATE_MEMBERSHIP',
    message: 'The requested organization roles are already assigned',
  });
}

function toOrganizationScope({ organization, user, membership, roles, organizationPublicId }) {
  return {
    user: user
      ? {
          id: user.id,
          status: user.status,
          tokenVersion: normalizeTokenVersionDecimal(user.token_version),
        }
      : null,
    orgScope: {
      requestedOrgId: organization?.id ?? null,
      organization: organization ? { id: organization.id, status: organization.status } : null,
      membership: membership
        ? {
            organizationId: membership.organization_id,
            userId: membership.user_id,
            status: membership.status,
            permissionVersion: normalizeTokenVersionDecimal(membership.permission_version),
            roles,
          }
        : null,
      organizationPublicId,
    },
  };
}

async function loadUnLockedActorContext(exec, { actorUserId, organizationPublicId }, repository) {
  const organization = await repository.findOrganizationByPublicId(exec, organizationPublicId);
  const user = await repository.findUserAuthById(exec, actorUserId);
  if (!organization) {
    return toOrganizationScope({ organization: null, user, membership: null, roles: [], organizationPublicId });
  }
  if (!user) {
    return toOrganizationScope({ organization, user: null, membership: null, roles: [], organizationPublicId });
  }
  const membership = await repository.findOrgMembership(exec, organization.id, actorUserId);
  const roles = membership
    ? (await repository.findActiveMembershipRoles(exec, membership.id)).map((row) => row.role_code)
    : [];
  return toOrganizationScope({ organization, user, membership, roles, organizationPublicId });
}

async function loadLockedAssignmentContext(exec, {
  actorUserId,
  organizationPublicId,
  initialContext,
  authorizedResources,
}, repository) {
  const organizationId = initialContext.orgScope?.requestedOrgId;
  const organization = await repository.lockOrganizationByIdAndPublicId(exec, organizationId, organizationPublicId, 'FOR SHARE');
  if (!organization) {
    return {
      ...toOrganizationScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }),
      assignmentTarget: null,
    };
  }

  const targetUserId = authorizedResources?.targetUserId ?? null;
  const userIds = Array.from(new Set([actorUserId, targetUserId].filter((id) => id !== null && id !== undefined)));
  const userRows = await repository.lockUsersByIds(exec, userIds, { includeEmail: true, lock: 'FOR SHARE' });
  const userById = new Map(userRows.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;
  const target = targetUserId === null ? null : (userById.get(String(targetUserId)) ?? null);

  const membershipCandidates = await repository.listOrgMembershipCandidatesByUserIds(exec, organization.id, userIds);
  const membershipRows = [];
  for (const candidate of membershipCandidates) {
    const isActorMembership = String(candidate.user_id) === String(actorUserId);
    const lockMode = isActorMembership ? 'FOR SHARE' : 'FOR UPDATE';
    const lockedRow = await repository.lockOrgMembershipById(exec, candidate.id, lockMode);
    if (lockedRow) membershipRows.push(lockedRow);
  }

  // Lock an absent target membership's unique-key gap after existing rows. A concurrent insert
  // receives a later auto-increment id; the locking read also sees rows committed after the snapshot.
  if (targetUserId !== null && String(targetUserId) !== String(actorUserId)) {
    const targetWasListed = membershipCandidates.some((row) => String(row.user_id) === String(targetUserId));
    if (!targetWasListed) {
      const currentTarget = await repository.lockTargetOrgMembershipForUpdate(exec, organization.id, targetUserId);
      if (currentTarget) membershipRows.push(currentTarget);
    }
  }

  const membershipByUserId = new Map(membershipRows.map((row) => [String(row.user_id), row]));
  const membershipIds = membershipRows.map((row) => row.id);
  const roleRows = await repository.lockMembershipRolesByMembershipIds(exec, membershipIds);

  const actorMembership = membershipByUserId.get(String(actorUserId)) ?? null;
  const actorRoles = actorMembership
    ? roleRows
        .filter((row) => String(row.org_membership_id) === String(actorMembership.id) && row.status === 'active')
        .map((row) => row.role_code)
    : [];
  const scope = toOrganizationScope({
    organization,
    user: actor,
    membership: actorMembership,
    roles: actorRoles,
    organizationPublicId,
  });
  const targetMembership = target ? (membershipByUserId.get(String(target.id)) ?? null) : null;
  const targetRoleRows = targetMembership
    ? roleRows.filter((row) => String(row.org_membership_id) === String(targetMembership.id))
    : [];

  return {
    ...scope,
    assignmentTarget: target
      ? {
          user: target,
          membership: targetMembership,
          roleRows: targetRoleRows,
        }
      : null,
  };
}

function invalidRoleDenial(roleValidationError, requestedRoles) {
  return {
    targetUserId: null,
    roles: null,
    rejection: roleValidationError,
    attemptedRoles: requestedRoles.map((role) => String(role).slice(0, 40)),
  };
}

function membershipAlreadyRevoked() {
  return new AppError({ statusCode: 409, code: 'MEMBERSHIP_ALREADY_REVOKED', message: 'Organization membership is already revoked' });
}

function lastOrgAdminProtected() {
  return new AppError({ statusCode: 409, code: 'LAST_ORG_ADMIN_PROTECTED', message: 'The last active organization administrator cannot be revoked' });
}

async function loadLockedRevocationContext(exec, { actorUserId, organizationPublicId, organizationId, membershipId, targetUserId }, repository) {
  // Exclusive organization lock serializes this revoke with member/role writes that use the
  // organization share lock, closing the last-admin and authorization TOCTOU window.
  const organization = await repository.lockOrganizationByIdAndPublicId(exec, organizationId, organizationPublicId, 'FOR UPDATE');
  if (!organization) return { ...toOrganizationScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }), target: null };

  // Discover current Org Admin candidates before locking users so lock order stays
  // strictly organizations -> users (sorted ascending) -> org_memberships -> membership_roles.
  const adminCandidateRows = await repository.findActiveOrgAdminUserIds(exec, organization.id);
  const adminCandidateIds = adminCandidateRows.map((row) => String(row.user_id));
  const userIds = [...new Set([String(actorUserId), String(targetUserId), ...adminCandidateIds])].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);
  const userRows = await repository.lockUsersByIds(exec, userIds, { includeVerifiedAt: true, lock: 'FOR SHARE' });
  const userById = new Map(userRows.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;
  const target = userById.get(String(targetUserId)) ?? null;
  const allOrgMembershipRows = await repository.lockAllOrgMembershipsForUpdate(exec, organization.id);
  const membership = allOrgMembershipRows.find((row) => String(row.id) === String(membershipId)) ?? null;
  if (!membership) return { ...toOrganizationScope({ organization, user: actor, membership: null, roles: [], organizationPublicId }), target: null };
  const memberIds = allOrgMembershipRows.map((row) => row.id);
  const roleRows = await repository.lockMembershipRolesByMembershipIds(exec, memberIds);
  const actorMembership = allOrgMembershipRows.find((row) => String(row.user_id) === String(actorUserId)) ?? null;
  const actorRoles = actorMembership
    ? roleRows.filter((row) => String(row.org_membership_id) === String(actorMembership.id) && row.status === 'active').map((row) => row.role_code)
    : [];
  return {
    ...toOrganizationScope({ organization, user: actor, membership: actorMembership, roles: actorRoles, organizationPublicId }),
    target: target && membership ? { user: target, membership, roles: roleRows.filter((row) => String(row.org_membership_id) === String(membership.id)), allOrgMembershipRows, allRoleRows: roleRows, userById } : null,
  };
}

async function loadLockedShareContext(exec, { actorUserId, organizationPublicId, organizationId, membershipId, targetUserId }, repository) {
  const organization = await repository.lockOrganizationByIdAndPublicId(exec, organizationId, organizationPublicId, 'FOR SHARE');
  if (!organization) {
    return {
      ...toOrganizationScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }),
      shareTarget: null,
    };
  }

  const userIds = [...new Set([String(actorUserId), ...(targetUserId !== null && targetUserId !== undefined ? [String(targetUserId)] : [])])]
    .sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const userRows = await repository.lockUsersByIds(exec, userIds, { lock: 'FOR SHARE' });
  const userById = new Map(userRows.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;

  const actorMembershipRef = await repository.findOrgMembership(exec, organization.id, actorUserId);
  const targetMembershipRef = targetUserId !== null && targetUserId !== undefined
    ? { id: String(membershipId) }
    : null;
  const membershipLockPlan = new Map();
  if (actorMembershipRef?.id !== undefined && actorMembershipRef?.id !== null) {
    membershipLockPlan.set(String(actorMembershipRef.id), 'FOR SHARE');
  }
  if (targetMembershipRef) {
    membershipLockPlan.set(String(targetMembershipRef.id), 'FOR UPDATE');
  }

  const lockedMemberships = new Map();
  const sortedMembershipIds = [...membershipLockPlan.keys()].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  for (const id of sortedMembershipIds) {
    const locked = await repository.lockOrgMembershipById(exec, id, membershipLockPlan.get(id));
    if (locked) lockedMemberships.set(String(locked.id), locked);
  }

  const actorMembership = actorMembershipRef ? (lockedMemberships.get(String(actorMembershipRef.id)) ?? null) : null;
  const targetMembership = targetMembershipRef ? (lockedMemberships.get(String(targetMembershipRef.id)) ?? null) : null;
  const lockedRoleRows = sortedMembershipIds.length > 0
    ? await repository.lockMembershipRolesByMembershipIds(exec, sortedMembershipIds)
    : [];
  const actorRoles = actorMembership
    ? lockedRoleRows
      .filter((row) => String(row.org_membership_id) === String(actorMembership.id) && row.status === 'active')
      .map((row) => row.role_code)
    : [];
  const targetRoles = targetMembership
    ? lockedRoleRows
      .filter((row) => String(row.org_membership_id) === String(targetMembership.id) && row.status === 'active')
      .map((row) => row.role_code)
    : [];

  return {
    ...toOrganizationScope({ organization, user: actor, membership: actorMembership, roles: actorRoles, organizationPublicId }),
    shareTarget: targetMembership && String(targetMembership.organization_id) === String(organization.id)
      ? { membership: targetMembership, roles: targetRoles }
      : null,
  };
}

/**
 * Exact-email, active/verified-user Direct Assignment in one approved Org.
 * The transaction coordinator performs the initial auth check, then ordered locks and a second auth check.
 */
const MEMBER_LIST = Object.freeze({ search: ['displayName', 'email'], sorts: { name: 'displayName', email: 'email' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'membershipId', ownsPaging: false });

// A role that is removed must not leave its duties behind: class assignments, journal consents and
// handled cases would otherwise come back silently if the role were granted again.
export async function releaseRemovedRoleDuties(tx, { organizationId, membershipId, userId, actorUserId, removed, remaining, reason }, repository = defaultRepository) {
  for (const role of removed) {
    if (role === 'employer') await revokeAllShares(tx, { membershipId, actorUserId }, repository);
    if (role === 'instructor' || role === 'mentor') {
      await repository.revokeInstructorAssignmentByRole(tx, { membershipId, role });
    }
    if (role === 'learner') {
      await repository.revokeAllCohortMemberships(tx, membershipId);
    }
  }
  const lostReviewer = removed.some((role) => role === 'instructor' || role === 'mentor')
    && !remaining.has('instructor') && !remaining.has('mentor');
  if (!lostReviewer) return;
  await repository.revokeGranteeConsents(tx, { organizationId, userId });
  const cases = await repository.lockSupportCasesForHandler(tx, { organizationId, userId });
  await repository.unassignSupportCasesForHandler(tx, { organizationId, userId });
  for (const supportCase of cases) {
    await repository.insertCaseStatusHistory(tx, {
      supportCaseId: supportCase.id,
      fromStatus: supportCase.status,
      toStatus: supportCase.status,
      changedByUserId: actorUserId,
      reason,
    });
  }
}

/**
 * Ends one membership and everything that hung on it, inside the caller's transaction.
 * Used when an admin removes a member, a member leaves, and a Platform Admin removes a last-role admin.
 * Internal groups the person owns pass to `successors` first; without a needed choice nothing changes.
 */
export async function releaseMembership(tx, { orgId, targetId, memberId, actorUserId, reason, successors = [], requestId = null }, repository = defaultRepository, endGroupMemberships = defaultSuccession) {
  const groups = await endGroupMemberships({ tx, userId: targetId, organizationId: orgId, successors, actorUserId, requestId, cause: { cause: 'org_membership_ended' } });
  const shares = await repository.lockActiveScopedShares(tx, memberId);
  const consents = await repository.lockActiveOrgConsents(tx, { organizationId: orgId, userId: targetId });
  const cases = await repository.lockSupportCasesForHandler(tx, { organizationId: orgId, userId: targetId });
  const proposals = await repository.lockImprovementProposalsForOwner(tx, { organizationId: orgId, userId: targetId });
  await repository.lockCohortMembershipsByMembership(tx, memberId);
  await repository.lockInstructorAssignmentsByMembership(tx, memberId);

  await repository.revokeActiveScopedShares(tx, memberId);
  await repository.revokeOrgConsents(tx, { organizationId: orgId, userId: targetId });
  await repository.unassignSupportCasesForHandler(tx, { organizationId: orgId, userId: targetId });
  for (const supportCase of cases) {
    await repository.insertCaseStatusHistory(tx, {
      supportCaseId: supportCase.id,
      fromStatus: supportCase.status,
      toStatus: supportCase.status,
      changedByUserId: actorUserId,
      reason,
    });
  }
  await revokeAllShares(tx, { membershipId: memberId, actorUserId }, repository);
  await repository.clearImprovementProposalOwners(tx, { organizationId: orgId, userId: targetId });
  await repository.revokeAllCohortMemberships(tx, memberId);
  await repository.revokeAllInstructorAssignments(tx, memberId);
  await repository.revokeAllActiveMembershipRoles(tx, { membershipId: memberId, actorUserId });
  await repository.revokeOrgMembership(tx, { membershipId: memberId, organizationId: orgId, actorUserId, reason });
  return { shares, consents, cases, proposals, groups };
}

export function createOrgAssignmentService({
  dbGateway, coordinator, auditWriter = null, repository = createTrustGovernanceRepository(), notifier = createNotificationWriter(), communityRepository = createCommunityRepository(),
} = {}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function' || typeof dbGateway.withConnection !== 'function') {
    throw new Error('createOrgAssignmentService requires dbGateway');
  }
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createOrgAssignmentService requires the shared authorization coordinator');
  }

  const endGroupMemberships = createGroupSuccession({ auditWriter, repository: communityRepository, notifier });

  /** Read-only work for an Organization Admin, or for any member when `anyMember` is set. */
  function readInOrganization({ authContext, organizationPublicId, anyMember = false, action }) {
    if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
    return coordinator.runAuthorizedTransaction({
      loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, ...(anyMember ? {} : { requiredOrgRoles: ['org_admin'] }), isMutation: false },
      action: async ({ tx, liveContext }) => {
        const organizationId = liveContext?.orgScope?.requestedOrgId;
        if (organizationId === null || organizationId === undefined) throw notFound();
        return action(tx, organizationId);
      },
    });
  }

  return Object.freeze({
    /** Internal groups that need a new owner before this person goes: a member, or the reader when no member is given. */
    async listGroupSuccessors({ authContext, organizationPublicId, membershipId = null, search = '' }) {
      if (membershipId !== null && !/^[1-9]\d{0,19}$/u.test(String(membershipId))) throw notFound();
      return readInOrganization({
        authContext,
        organizationPublicId,
        anyMember: membershipId === null,
        action: async (tx, organizationId) => {
          const userId = membershipId === null ? authContext.userId : (await repository.findOrgMembershipUserIdById(tx, membershipId, organizationId))[0]?.user_id;
          const person = userId === undefined ? null : await communityRepository.findPublicUserById(tx, userId);
          if (!person) throw notFound();
          return { items: await listSuccessorChoices(tx, repository, { userPublicId: person.publicId, organizationId, search }) };
        },
      });
    },

    async listOwnerlessGroups({ authContext, organizationPublicId, search = '' }) {
      return readInOrganization({
        authContext,
        organizationPublicId,
        action: async (tx, organizationId) => ({ items: await listOwnerlessChoices(tx, repository, await communityRepository.listOwnerlessGroups(tx, { organizationId }), { search }) }),
      });
    },

    async assignGroupOwner({ authContext, organizationPublicId, groupPublicId, payload, requestId }) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      const dto = parsePlatformSchema(groupOwnerBodySchema, payload);
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: true },
        lockAuthorizedResources: ({ tx, liveContext }) => loadLockedAssignmentContext(tx, { actorUserId: authContext.userId, organizationPublicId, initialContext: liveContext }, repository),
        action: async ({ tx, liveContext }) => {
          await rescueOwnerlessGroup(tx, {
            organizationId: liveContext.orgScope.requestedOrgId, groupPublicId, successorUserPublicId: dto.userPublicId, actorUserId: authContext.userId,
          }, { repository: communityRepository, notifier });
          return { statusCode: 200, data: { groupPublicId, userPublicId: dto.userPublicId, roleCode: 'group_owner' }, auditOverrides: { metadata: { successorUserPublicId: dto.userPublicId } } };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'COMMUNITY_GROUP_OWNER_ASSIGNED', targetType: 'study_group', targetRef: groupPublicId, outcome: 'success', reasonText: dto.reason },
      });
    },

    async authorizeOrgAdminForDirectAssignment({ authContext, organizationPublicId }) {
      if (!authContext?.userId) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const authorizedContext = await coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
        }, repository),
        authzCriteria: {
          expectedTokenVersion: authContext.tokenVersion,
          requiredOrgRoles: ['org_admin'],
          isMutation: true,
        },
        action: ({ liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          return Object.freeze({
            organizationId: String(organizationId),
            organizationPublicId,
          });
        },
      });
      return authorizedContext;
    },

    async listMembers({ authContext, organizationPublicId, limit = 20, offset = 0, query = undefined, includeRoleCounts = false } = {}) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      if (![20, 100].includes(limit) || !Number.isInteger(offset) || offset < 0 || offset > 1_000_000) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Organization member query is invalid' });
      }
      const list = parseListQuery(query, MEMBER_LIST);
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: false },
        action: async ({ tx, liveContext }) => {
          const orgId = liveContext?.orgScope?.requestedOrgId;
          if (orgId === null || orgId === undefined) throw notFound();
          const { members, rolesByMembership, employerIds, shareRows, total, foundPagination, totals } = await repository.listOrgMembers(tx, {
            organizationId: orgId,
            limit,
            offset,
            list,
            includeRoleCounts,
          });
          const sharesByMembership = new Map();
          for (const row of shareRows) {
            const key = String(row.org_membership_id);
            sharesByMembership.set(key, [...(sharesByMembership.get(key) ?? []), row.share_code]);
          }
          return {
            items: members.map((member) => ({
              membershipId: String(member.membershipId),
              userPublicId: member.userPublicId,
              displayName: member.displayName,
              email: member.email,
              roles: rolesByMembership.get(String(member.membershipId)) ?? [],
              ...(employerIds.includes(member.membershipId) ? { shares: sharesByMembership.get(String(member.membershipId)) ?? [] } : {}),
            })),
            pagination: foundPagination ?? { limit, offset, total },
            ...(totals ? { roleCounts: Object.fromEntries(totals.map((row) => [row.role_code, Number(row.total)])) } : {}),
          };
        },
      });
    },

    async updateMemberRoles({ authContext, organizationPublicId, membershipId, payload, requestId }) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      if (!/^[1-9]\d{0,19}$/u.test(String(membershipId))) throw notFound();
      const dto = parseOrgMembershipRolesUpdateBody(payload);
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: true },
        resolveAuthorizedResources: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          let roles;
          try { roles = dto.roles.length === 0 ? [] : assertOrgAdminAssignableRoles(dto.roles.map((role) => role.toLowerCase())); }
          catch (error) {
            if (error instanceof AppError && error.statusCode === 403) return invalidRoleDenial(error, dto.roles);
            throw error;
          }
          if (roles === undefined) throw notFound();
          const rows = await repository.findOrgMembershipUserIdById(tx, membershipId, organizationId);
          if (rows.length === 0) throw notFound();
          return { targetUserId: rows[0].user_id, roles };
        },
        lockAuthorizedResources: ({ tx, liveContext, authorizedResources }) => loadLockedAssignmentContext(tx, {
          actorUserId: authContext.userId, organizationPublicId, initialContext: liveContext, authorizedResources,
        }, repository),
        action: async ({ tx, liveContext, authorizedResources }) => {
          if (authorizedResources?.rejection) return rejectAfterAuthorizedAudit(authorizedResources.rejection, {
            outcome: 'denied', targetType: 'organization', targetRef: organizationPublicId,
            reasonText: 'Org Admin attempted a role update outside the approved allowlist.',
            metadata: { attemptedRoles: authorizedResources.attemptedRoles },
          });
          const roles = authorizedResources.roles;
          const target = liveContext.assignmentTarget;
          const membership = target?.membership;
          if (!target?.user || !membership || String(membership.id) !== String(membershipId) || membership.status !== 'active'
            || target.user.status !== 'active' || !target.user.email_verified_at) throw notFound();
          if (String(target.user.id) === String(authContext.userId)) {
            return rejectAfterAuthorizedAudit(
              new AppError({ statusCode: 403, code: 'SELF_ASSIGNMENT_FORBIDDEN', message: 'Direct role update cannot be used for self-elevation' }),
              {
                outcome: 'denied',
                targetType: 'org_membership',
                targetRef: String(membership.id),
                reasonText: 'Org Admin attempted self-targeted role update.',
                metadata: { attemptedRoles: roles },
              },
            );
          }
          const keepsOrgAdmin = target.roleRows.some((row) => row.status === 'active' && row.role_code === 'org_admin');
          if (roles.length === 0 && !keepsOrgAdmin) {
            throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'At least one assignable organization role is required' });
          }
          const activeAssignable = target.roleRows.filter((row) => row.status === 'active' && ['learner', 'instructor', 'mentor', 'employer'].includes(row.role_code)).map((row) => row.role_code);
          const nextSet = new Set(roles);
          const currentSet = new Set(activeAssignable);
          const toAdd = roles.filter((role) => !currentSet.has(role));
          const toRemove = activeAssignable.filter((role) => !nextSet.has(role));
          if (toAdd.length === 0 && toRemove.length === 0) return { statusCode: 200, data: { membershipId: String(membership.id), roles: activeAssignable } };
          // Removing extra roles from an administrator is allowed even when older data holds a forbidden set.
          if (toAdd.length > 0 || !keepsOrgAdmin) assertOrgRoleSet(keepsOrgAdmin ? [...roles, 'org_admin'] : roles);
          if (toAdd.length > 0) await assertNotOwnAppointer(tx, { organizationId: liveContext.orgScope.requestedOrgId, actorUserId: authContext.userId, targetUserId: target.user.id }, repository);

          // Without an internal role the person is an outside partner and leaves the organization's internal groups.
          const losesGroups = hasInternalOrgRole(activeAssignable) && !keepsOrgAdmin && !hasInternalOrgRole(roles);
          if (losesGroups) {
            await endGroupMemberships({
              tx, userId: target.user.id, organizationId: liveContext.orgScope.requestedOrgId, successors: dto.communityOwnerSuccessors,
              actorUserId: authContext.userId, requestId: requestId ?? null, cause: { cause: 'org_role_changed' },
            });
          }

          const roleRows = new Map(target.roleRows.map((row) => [row.role_code, row]));
          for (const role of toRemove) {
            const row = roleRows.get(role);
            await repository.revokeMembershipRoleById(tx, { roleId: row.id, actorUserId: authContext.userId });
          }
          for (const role of toAdd) {
            const old = roleRows.get(role);
            if (old) await repository.reactivateMembershipRoleById(tx, { roleId: old.id, actorUserId: authContext.userId });
            else await repository.insertMembershipRole(tx, { membershipId: membership.id, roleCode: role, assignedByUserId: authContext.userId });
          }
          await releaseRemovedRoleDuties(tx, {
            organizationId: liveContext.orgScope.requestedOrgId,
            membershipId: membership.id,
            userId: target.user.id,
            actorUserId: authContext.userId,
            removed: toRemove,
            remaining: nextSet,
            reason: dto.reason,
          }, repository);
          await repository.incrementOrgMembershipPermissionVersion(tx, { membershipId: membership.id, requireActive: true });
          await notifier.notify(tx, {
            event: 'ORG_ROLES_CHANGED',
            to: target.user.id,
            actorUserId: authContext.userId,
            organizationId: liveContext.orgScope.requestedOrgId,
            params: { added: toAdd, removed: toRemove, roles: [...roles, ...(keepsOrgAdmin ? ['org_admin'] : [])] },
          });
          return {
            statusCode: 200,
            data: { membershipId: String(membership.id), roles },
            auditOverrides: {
              targetType: 'org_membership',
              targetRef: String(membership.id),
              reasonText: dto.reason,
              metadata: {
                rolesBefore: [...currentSet, ...(keepsOrgAdmin ? ['org_admin'] : [])],
                rolesAfter: [...roles, ...(keepsOrgAdmin ? ['org_admin'] : [])],
                rolesAdded: toAdd,
                rolesRemoved: toRemove,
              },
            },
          };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: 'ORG_MEMBER_ROLES_UPDATED', targetType: 'org_membership', targetRef: String(membershipId), outcome: 'success', reasonText: dto.reason },
        retrySafe: true,
      });
    },

    async assignMember({ authContext, organizationPublicId, payload, requestId }) {
      if (!authContext?.userId) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const dto = parseOrgDirectAssignmentBody(payload);

      try {
        return await coordinator.runAuthorizedTransaction({
          loadContext: (tx) => loadUnLockedActorContext(tx, {
            actorUserId: authContext.userId,
            organizationPublicId,
          }, repository),
          authzCriteria: {
            expectedTokenVersion: authContext.tokenVersion,
            requiredOrgRoles: ['org_admin'],
            isMutation: true,
          },
          resolveAuthorizedResources: async ({ tx }) => {
            let roles;
            try {
              roles = assertOrgAdminAssignableRoles(dto.roles.map((role) => role.toLowerCase()));
            } catch (error) {
              if (error instanceof AppError && error.statusCode === 403) {
                return invalidRoleDenial(error, dto.roles);
              }
              throw error;
            }

            const targetUserId = await repository.findActiveVerifiedUserIdByEmail(tx, dto.email);
            if (targetUserId === null) throw notFound();
            return { targetUserId, roles };
          },
          lockAuthorizedResources: ({ tx, liveContext, authorizedResources }) => loadLockedAssignmentContext(tx, {
            actorUserId: authContext.userId,
            organizationPublicId,
            initialContext: liveContext,
            authorizedResources,
          }, repository),
          action: async ({ tx, liveContext, authorizedResources }) => {
            if (authorizedResources?.rejection) {
              return rejectAfterAuthorizedAudit(authorizedResources.rejection, {
                outcome: 'denied',
                targetType: 'organization',
                targetRef: organizationPublicId,
                reasonText: 'Org Admin attempted an assignment outside the approved role allowlist.',
                metadata: { attemptedRoles: authorizedResources.attemptedRoles },
              });
            }

            const target = liveContext.assignmentTarget?.user;
            if (
              !target
              || target.status !== 'active'
              || target.email_verified_at === null
              || target.email_verified_at === undefined
              || target.email_normalized !== dto.email
            ) {
              throw notFound();
            }
            if (String(target.id) === String(authContext.userId)) {
              const error = new AppError({
                statusCode: 403,
                code: 'SELF_ASSIGNMENT_FORBIDDEN',
                message: 'Direct assignment cannot be used for self-assignment',
              });
              return rejectAfterAuthorizedAudit(error, {
                outcome: 'denied',
                targetType: 'user',
                targetRef: String(target.id),
                reasonText: 'Org Admin attempted self-assignment.',
                metadata: { attemptedRoles: authorizedResources.roles },
              });
            }

            const requestedRoles = authorizedResources.roles;
            let membership = liveContext.assignmentTarget.membership;
            const existingRoleRows = liveContext.assignmentTarget.roleRows;
            const activeRoles = new Set(existingRoleRows.filter((row) => row.status === 'active').map((row) => row.role_code));
            const rolesToActivate = requestedRoles.filter((role) => !activeRoles.has(role));
            const membershipWasActive = membership?.status === 'active';
            const rolesToDeactivate = membership?.status === 'revoked'
              ? existingRoleRows.filter((row) => row.status === 'active' && !requestedRoles.includes(row.role_code))
              : [];
            if (membershipWasActive && rolesToActivate.length === 0) throw duplicateAssignment();
            assertOrgRoleSet([...(membershipWasActive ? activeRoles : []), ...requestedRoles]);
            await assertNotOwnAppointer(tx, { organizationId: liveContext.orgScope.requestedOrgId, actorUserId: authContext.userId, targetUserId: target.id }, repository);

            let membershipAction;
            if (!membership) {
              const insertResult = await repository.insertOrgMembership(tx, {
                userId: target.id,
                organizationId: liveContext.orgScope.requestedOrgId,
                assignedByUserId: authContext.userId,
                explicitDefaults: true,
              });
              membership = { id: insertResult.insertId, status: 'active' };
              membershipAction = 'created';
            } else if (membership.status === 'revoked') {
              await repository.reactivateOrgMembership(tx, {
                membershipId: membership.id,
                organizationId: liveContext.orgScope.requestedOrgId,
                userId: target.id,
                assignedByUserId: authContext.userId,
              });
              membershipAction = 'reactivated';
            } else {
              membershipAction = rolesToActivate.length > 0 ? 'roles_added' : 'unchanged';
            }

            if (rolesToActivate.includes('employer')) await revokeAllShares(tx, { membershipId: membership.id, actorUserId: authContext.userId }, repository);
            const existingRolesByCode = new Map(existingRoleRows.map((row) => [row.role_code, row]));
            for (const roleRow of rolesToDeactivate) {
              await repository.revokeMembershipRoleById(tx, { roleId: roleRow.id, actorUserId: authContext.userId });
            }
            for (const role of rolesToActivate) {
              const existingRole = existingRolesByCode.get(role);
              if (existingRole) {
                await repository.reactivateMembershipRoleById(tx, { roleId: existingRole.id, actorUserId: authContext.userId });
              } else {
                await repository.insertMembershipRole(tx, {
                  membershipId: membership.id,
                  roleCode: role,
                  assignedByUserId: authContext.userId,
                });
              }
              await repository.ensureOnboardingProgress(tx, {
                userId: target.id,
                programKey: `learnloop-core:org:${liveContext.orgScope.requestedOrgId}:${role}`,
              });
            }

            if (membership && membership.status === 'active' && rolesToActivate.length > 0 && membershipWasActive) {
              await repository.incrementOrgMembershipPermissionVersion(tx, {
                membershipId: membership.id,
                organizationId: liveContext.orgScope.requestedOrgId,
                userId: target.id,
              });
            }

            await notifier.notify(tx, {
              event: membershipWasActive ? 'ORG_ROLES_CHANGED' : 'ORG_MEMBER_ADDED',
              to: target.id,
              actorUserId: authContext.userId,
              organizationId: liveContext.orgScope.requestedOrgId,
              params: membershipWasActive
                ? { added: rolesToActivate, removed: [], roles: [...activeRoles, ...rolesToActivate] }
                : { roles: requestedRoles },
            });

            return {
              statusCode: membershipAction === 'created' ? 201 : 200,
              data: {
                organizationId: organizationPublicId,
                membershipStatus: 'active',
                assignedRoles: requestedRoles.map((role) => role.toUpperCase()),
              },
              auditOverrides: {
                targetType: 'org_membership',
                targetRef: String(membership.id),
                outcome: 'success',
                reasonText: dto.reason,
                metadata: {
                  membershipAction,
                  rolesActivated: rolesToActivate,
                  rolesRevoked: rolesToDeactivate.map((row) => row.role_code),
                },
              },
            };
          },
          auditEvent: {
            requestId: requestId ?? null,
            actionCode: 'ORG_MEMBER_DIRECT_ASSIGNMENT',
            targetType: 'organization',
            targetRef: organizationPublicId,
            outcome: 'success',
            reasonText: dto.reason,
            metadata: { requestedRoles: dto.roles.map((role) => role.toLowerCase()) },
          },
          retrySafe: true,
        });
      } catch (error) {
        if (error?.errno === 1062 || error?.code === 'ER_DUP_ENTRY') throw duplicateAssignment();
        throw error;
      }
    },

    async leaveOrganization({ authContext, organizationPublicId, payload, requestId }) {
      return this.revokeMember({ authContext, organizationPublicId, payload, requestId, selfLeave: true });
    },

    // share one item with one employer membership, or take it back.
    async setShare({ authContext, organizationPublicId, membershipId, payload, requestId, share }) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      if (!/^[1-9]\d{0,19}$/u.test(String(membershipId))) throw notFound();
      const dto = parseOrgShareBody(payload);
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: true },
        resolveAuthorizedResources: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          const rows = await repository.findOrgMembershipUserIdById(tx, membershipId, organizationId);
          return {
            organizationId,
            membershipId: String(membershipId),
            targetUserId: rows[0]?.user_id ?? null,
          };
        },
        lockAuthorizedResources: ({ tx, authorizedResources }) => loadLockedShareContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
          ...authorizedResources,
        }, repository),
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          const target = liveContext.shareTarget;
          if (!target || target.membership.status !== 'active' || String(target.membership.organization_id) !== String(organizationId)) {
            throw notFound();
          }
          if (!target.roles.includes('employer')) {
            throw new AppError({ statusCode: 409, code: 'STATE_CONFLICT', message: 'Sharing applies to members with the employer role' });
          }
          if (share) {
            await assertNotOwnAppointer(tx, { organizationId, actorUserId: authContext.userId, targetUserId: target.membership.user_id }, repository);
            await repository.grantShare(tx, {
              organizationId,
              membershipId,
              shareCode: dto.shareCode,
              actorUserId: authContext.userId,
            });
          } else {
            await repository.revokeShare(tx, {
              membershipId,
              shareCode: dto.shareCode,
              actorUserId: authContext.userId,
            });
          }
          await notifier.notify(tx, {
            event: share ? 'ORG_SHARE_GRANTED' : 'ORG_SHARE_REVOKED',
            to: target.membership.user_id,
            actorUserId: authContext.userId,
            organizationId,
            params: { shareCode: dto.shareCode },
          });
          return {
            statusCode: 200,
            data: { membershipId: String(membershipId), shareCode: dto.shareCode, shared: share },
            auditOverrides: { targetType: 'org_membership', targetRef: String(membershipId), reasonText: dto.reason, metadata: { shareCode: dto.shareCode, shared: share } },
          };
        },
        auditEvent: { requestId: requestId ?? null, actionCode: share ? 'ORG_SHARE_GRANTED' : 'ORG_SHARE_REVOKED', targetType: 'org_membership', targetRef: String(membershipId), outcome: 'success', reasonText: dto.reason },
        retrySafe: true,
      });
    },

    async revokeMember({ authContext, organizationPublicId, membershipId, payload, requestId, selfLeave = false }) {
      if (!authContext?.userId) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const dto = parseOrgMembershipRevocationBody(payload);
      if (!selfLeave && !/^[1-9]\d{0,19}$/u.test(String(membershipId))) throw notFound();
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }, repository),
        authzCriteria: {
          expectedTokenVersion: authContext.tokenVersion,
          ...(selfLeave ? {} : { requiredOrgRoles: ['org_admin'] }),
          isMutation: true,
        },
        resolveAuthorizedResources: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          const rows = await repository.findOrgMembershipForRevoke(tx, {
            organizationId,
            lookupId: selfLeave ? authContext.userId : membershipId,
            selfLeave,
          });
          if (!rows[0]) throw notFound();
          return { organizationId, membershipId: rows[0].id, targetUserId: rows[0].user_id };
        },
        lockAuthorizedResources: ({ tx, authorizedResources }) => loadLockedRevocationContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
          ...authorizedResources,
        }, repository),
        action: async ({ tx, liveContext }) => {
          const target = liveContext.target;
          if (!target || !target.user || String(target.membership.organization_id) !== String(liveContext.orgScope.requestedOrgId)) throw notFound();
          if (target.membership.status !== 'active') throw membershipAlreadyRevoked();
          const isOrgAdmin = target.roles.some((row) => row.status === 'active' && row.role_code === 'org_admin');
          if (isOrgAdmin) {
            const activeAdminMemberships = liveContext.target.allOrgMembershipRows
              .filter((row) => row.status === 'active')
              .filter((row) => liveContext.target.allRoleRows.some((role) => String(role.org_membership_id) === String(row.id) && role.status === 'active' && role.role_code === 'org_admin'));
            if (activeAdminMemberships.some((row) => !liveContext.target.userById.has(String(row.user_id)))) {
              throw new AppError({ statusCode: 409, code: 'RESOURCE_CONFLICT', message: 'Organization administrator scope changed concurrently; please retry' });
            }
            const activeAdminMembershipIds = new Set(activeAdminMemberships
              .filter((row) => {
                const memberUser = liveContext.target.userById.get(String(row.user_id));
                return memberUser?.status === 'active'
                  && memberUser.email_verified_at !== null
                  && memberUser.email_verified_at !== undefined;
              })
              .map((row) => String(row.id)));
            if (activeAdminMembershipIds.size <= 1) throw lastOrgAdminProtected();
          }
          if (!selfLeave && String(target.user.id) === String(authContext.userId)) {
            throw new AppError({ statusCode: 403, code: 'SELF_REVOCATION_FORBIDDEN', message: 'Use the organization self-leave flow to revoke your own membership' });
          }
          if (!selfLeave && isOrgAdmin) {
            throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Only a Platform Admin can remove an Organization Admin' });
          }

          const orgId = liveContext.orgScope.requestedOrgId;
          const targetId = target.user.id;
          const memberId = target.membership.id;
          const { shares, consents, cases, proposals, groups } = await releaseMembership(tx, {
            orgId,
            targetId,
            memberId,
            actorUserId: authContext.userId,
            reason: dto.reason,
            successors: dto.communityOwnerSuccessors,
            requestId: requestId ?? null,
          }, repository, endGroupMemberships);
          await notifier.notify(tx, { event: 'ORG_MEMBER_REMOVED', to: targetId, actorUserId: authContext.userId, organizationId: orgId });
          return {
            statusCode: 200,
            data: { organizationId: organizationPublicId, membershipId: String(memberId), membershipStatus: 'revoked', invalidatedShares: shares.length, revokedOrgConsents: consents.length, unassignedCases: cases.length, returnedProposalsToQueue: proposals.length, transferredGroups: groups.transferredGroups.length, archivedGroups: groups.archivedGroups.length },
            auditOverrides: {
              targetType: 'org_membership', targetRef: String(memberId), outcome: 'success', reasonText: dto.reason,
              ...(selfLeave ? { actionCode: 'ORG_MEMBER_LEFT' } : {}),
              metadata: { membershipStatus: 'revoked', invalidatedShares: shares.length, revokedOrgConsents: consents.length, unassignedCases: cases.length, returnedProposalsToQueue: proposals.length },
            },
          };
        },
        auditEvent: {
          requestId: requestId ?? null,
          actionCode: 'ORG_MEMBER_MEMBERSHIP_REVOKED',
          targetType: 'org_membership',
          targetRef: String(membershipId),
          outcome: 'success',
          reasonText: dto.reason,
          metadata: {},
        },
        retrySafe: true,
      });
    },
  });
}
