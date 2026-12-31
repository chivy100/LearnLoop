import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createGroupSuccession } from '../community/group-succession.js';
import { hasInternalOrgRole } from './permission-policy.js';
import { releaseMembership, releaseRemovedRoleDuties } from './org-assignment.service.js';
import { assertNotPrivilegedPlatform, isAffiliated, recusalRequired } from './role-policy.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Each change has its own name in the log and in the notice every member gets.
const TRANSITIONS = Object.freeze({
  'draft:approved': Object.freeze({ actionCode: 'PLATFORM_ORG_APPROVED', event: 'ORG_APPROVED' }),
  'approved:suspended': Object.freeze({ actionCode: 'PLATFORM_ORG_SUSPENDED', event: 'ORG_SUSPENDED' }),
  'suspended:approved': Object.freeze({ actionCode: 'PLATFORM_ORG_REOPENED', event: 'ORG_REOPENED' }),
});

function invalidInput(message = 'Organization administration input is invalid') {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message });
}

function resourceNotFound() {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization or eligible user was not found' });
}

function loadUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    publicId: row.public_id,
    status: row.status,
    tokenVersion: normalizeTokenVersionDecimal(row.token_version),
  };
}

export function createPlatformOrganizationService({
  coordinator,
  verifyStepUp = verifyTransactionalPasswordStepUp,
  repository = createTrustGovernanceRepository(),
  notifier = createNotificationWriter(),
  auditWriter = null,
  endGroupMemberships = createGroupSuccession({ auditWriter, notifier }),
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createPlatformOrganizationService requires the shared authz transaction coordinator');
  }
  if (typeof verifyStepUp !== 'function') {
    throw new Error('createPlatformOrganizationService requires a password step-up verifier');
  }

  function requireStepUp(stepUpPassword) {
    if (typeof stepUpPassword !== 'string' || stepUpPassword.length === 0) throw invalidInput('Password confirmation is required');
  }

  async function verifyStepUpInsideTransaction(tx, actorUserId, stepUpPassword) {
    if (await verifyStepUp({ tx, userId: actorUserId, password: stepUpPassword }) !== true) {
      throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
    }
  }

  async function loadActor(tx, actorUserId, { lock = false } = {}) {
    const actor = loadUser(await repository.findUserWithPublicIdById(tx, actorUserId, { lock: lock ? 'FOR SHARE' : null }));
    if (!actor) return null;
    const roles = await repository.findActivePlatformRoles(tx, actor.id, { lock: lock ? 'FOR SHARE' : null });
    return { ...actor, platformRoles: roles.map((row) => row.role_code) };
  }

  async function createDraft({ authContext, name, requestId, stepUpPassword, allowDuplicateName = false }) {
    requireStepUp(stepUpPassword);
    const cleanName = typeof name === 'string' ? name.trim() : '';
    if (!cleanName || cleanName.length > 200 || /[\u0000-\u001F\u007F]/u.test(cleanName)) throw invalidInput('Organization name must be 1–200 characters');
    const publicId = randomUUID();
    // DDL requires a unique ASCII slug; using the generated public id avoids lossy transliteration
    // and name-collision policy that is not part of the approved API contract.
    const slug = `org-${publicId}`;

    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      lockAuthorizedResources: async ({ tx }) => ({ user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null }),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyStepUpInsideTransaction(tx, liveContext.user.id, stepUpPassword);
        // Two organizations may share a name, but the administrator says so rather than making one by mistake.
        if (!allowDuplicateName && await repository.findOrganizationByName(tx, cleanName)) {
          throw new AppError({ statusCode: 409, code: 'ORG_NAME_IN_USE', message: 'Another organization has this name' });
        }
        const insert = await repository.insertDraftOrganization(tx, {
          publicId,
          slug,
          name: cleanName,
          createdByUserId: liveContext.user.id,
        });
        return {
          statusCode: 201,
          data: { organizationId: publicId, name: cleanName, status: 'draft' },
          auditOverrides: {
            organizationId: insert.insertId,
            targetType: 'organization',
            targetRef: publicId,
            actionCode: 'PLATFORM_ORG_DRAFT_CREATED',
            metadata: { status: 'draft', internalIdAllocated: Boolean(insert.insertId) },
          },
        };
      },
      auditEvent: {
        requestId: requestId ?? null,
        actionCode: 'PLATFORM_ORG_DRAFT_CREATED',
        targetType: 'organization',
        targetRef: publicId,
        outcome: 'success',
      },
      retrySafe: false,
    });
  }

  async function setStatus({ authContext, organizationPublicId, status, reason, requestId, stepUpPassword }) {
    requireStepUp(stepUpPassword);
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!UUID_PATTERN.test(String(organizationPublicId ?? '')) || !['approved', 'suspended'].includes(status)) throw invalidInput();
    if (!cleanReason || cleanReason.length > 500 || /[\u0000-\u001F\u007F]/u.test(cleanReason)) throw invalidInput('A valid reason is required');

    const resource = await coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => ({ organization: await repository.findOrganizationByPublicId(tx, organizationPublicId) }),
      lockAuthorizedResources: async ({ tx, authorizedResources }) => {
        const candidate = authorizedResources?.organization;
        if (!candidate) return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization: null };
        const organization = await repository.lockOrganizationByIdAndPublicId(tx, candidate.id, organizationPublicId, 'FOR UPDATE');
        return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyStepUpInsideTransaction(tx, liveContext.user.id, stepUpPassword);
        const organization = liveContext.organization;
        if (!organization) throw resourceNotFound();
        const refused = await assertUnaffiliated(tx, organization.id, liveContext.user.id);
        if (refused) return refused;
        const key = `${organization.status}:${status}`;
        const transition = Object.hasOwn(TRANSITIONS, key) ? TRANSITIONS[key] : null;
        if (!transition) {
          throw new AppError({ statusCode: 409, code: 'INVALID_STATE_TRANSITION', message: 'Organization status transition is not allowed' });
        }

        if (status === 'approved') {
          // Approval is serialized by the organization FOR UPDATE lock. Identity/membership/role
          // writes for Org Admin assignment must take this same lock before changing Q1 inputs.
          const membershipCandidates = await repository.listActiveOrgMembershipUsers(tx, organization.id);
          const userIds = [...new Set(membershipCandidates.map((row) => String(row.user_id)))].sort(
            (left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0,
          );
          let usersById = new Map();
          if (userIds.length > 0) {
            const users = await repository.lockUsersStatusAndVerificationByIds(tx, userIds);
            usersById = new Map(users.map((row) => [String(row.id), row]));
          }
          const lockedMemberships = membershipCandidates.length > 0
            ? await repository.lockActiveOrgMembershipsForUpdate(tx, organization.id)
            : [];
          const membershipIds = lockedMemberships.map((row) => row.id);
          const roles = membershipIds.length > 0
            ? await repository.lockMembershipRolesByMembershipIds(tx, membershipIds)
            : [];
          const hasEligibleOrgAdmin = lockedMemberships.some((membership) => {
            const user = usersById.get(String(membership.user_id));
            return user?.status === 'active'
              && user.email_verified_at !== null
              && roles.some((role) => String(role.org_membership_id) === String(membership.id)
                && role.role_code === 'org_admin' && role.status === 'active');
          });
          if (!hasEligibleOrgAdmin) {
            throw new AppError({ statusCode: 409, code: 'ORG_ADMIN_REQUIRED', message: 'An active, verified Organization Admin is required before approval' });
          }
          await repository.approveOrganization(tx, { organizationId: organization.id, verifiedByUserId: liveContext.user.id });
        } else {
          await repository.suspendOrganization(tx, { organizationId: organization.id, reason: cleanReason });
        }
        const members = await repository.listActiveOrgMembershipUsers(tx, organization.id);
        await notifier.notify(tx, {
          event: transition.event,
          to: members.map((row) => row.user_id),
          actorUserId: liveContext.user.id,
          organizationId: organization.id,
        });
        return {
          statusCode: 200,
          data: { organizationId: organization.public_id, status },
          auditOverrides: {
            organizationId: organization.id,
            actionCode: transition.actionCode,
            targetType: 'organization',
            targetRef: organization.public_id,
            reasonText: cleanReason,
            metadata: { previousStatus: organization.status, status },
          },
        };
      },
      auditEvent: {
        requestId: requestId ?? null,
        actionCode: 'PLATFORM_ORG_STATUS_CHANGED',
        targetType: 'organization',
        targetRef: organizationPublicId,
        outcome: 'success',
        reasonText: cleanReason,
      },
      retrySafe: false,
    });
    return resource;
  }

  // a privileged decision about an organization the actor belongs to goes to another Platform Admin.
  async function assertUnaffiliated(tx, organizationId, actorUserId) {
    if (await isAffiliated(tx, { organizationId, userId: actorUserId }, repository)) {
      return rejectAfterAuthorizedAudit(recusalRequired('You belong to this organization, so another Platform Admin has to decide'), {
        outcome: 'denied', organizationId, targetType: 'organization', reasonText: 'Recused: the actor is a member of the organization.', metadata: { recusal: 'affiliation' },
      });
    }
    return null;
  }

  async function assignOrgAdmin({ authContext, organizationPublicId, targetUserPublicId, requestId, stepUpPassword, replaceRoles = false, reason = null }) {
    requireStepUp(stepUpPassword);
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (cleanReason.length > 500) throw invalidInput();
    if (!UUID_PATTERN.test(String(organizationPublicId ?? '')) || !UUID_PATTERN.test(String(targetUserPublicId ?? ''))) throw invalidInput();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => {
        const organization = await repository.findOrganizationIdAndPublicIdByPublicId(tx, organizationPublicId);
        const targetUser = await repository.findUserIdAndPublicIdByPublicId(tx, targetUserPublicId);
        return { organization, targetUser };
      },
      lockAuthorizedResources: async ({ tx, authorizedResources }) => {
        const org = authorizedResources?.organization;
        if (!org) return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization: null, targetUser: null };
        const organization = await repository.lockOrganizationByIdForUpdate(tx, org.id);
        if (!organization || !authorizedResources.targetUser) {
          return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization, targetUser: null };
        }
        const ids = [...new Set([String(authContext.userId), String(authorizedResources.targetUser.id)])]
          .sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
        const users = await repository.lockUsersByIds(tx, ids, { includeVerifiedAt: true, lock: 'FOR SHARE' });
        const actorRow = users.find((row) => String(row.id) === String(authContext.userId));
        const targetUser = users.find((row) => String(row.id) === String(authorizedResources.targetUser.id)) ?? null;
        const actor = loadUser(actorRow);
        const membership = targetUser
          ? await repository.lockOrgMembershipStatusForUpdate(tx, organization.id, targetUser.id)
          : null;
        const roleRows = membership
          ? await repository.lockMembershipRolesByMembershipId(tx, membership.id)
          : [];
        // Acquire platform_role_grants after org_memberships/membership_roles to preserve DAG order.
        const actorRoles = actor
          ? await repository.findActivePlatformRoles(tx, actor.id, { lock: 'FOR SHARE' })
          : [];
        return {
          user: actor ? { ...actor, platformRoles: actorRoles.map((row) => row.role_code) } : null,
          orgScope: null,
          organization,
          targetUser,
          membership,
          roleRows,
        };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyStepUpInsideTransaction(tx, liveContext.user.id, stepUpPassword);
        const { organization, targetUser, membership, roleRows } = liveContext;
        if (!organization || !targetUser || targetUser.public_id !== targetUserPublicId || targetUser.status !== 'active' || !targetUser.email_verified_at) throw resourceNotFound();
        // A Platform Admin appoints other people: taking the role would open the organization's data to themselves.
        if (String(targetUser.id) === String(liveContext.user.id)) {
          throw new AppError({ statusCode: 403, code: 'SELF_ASSIGNMENT_FORBIDDEN', message: 'Platform Admin cannot appoint themselves as Organization Admin' });
        }
        const refused = await assertUnaffiliated(tx, organization.id, liveContext.user.id);
        if (refused) return refused;
        await assertNotPrivilegedPlatform(tx, targetUser.id, repository);
        // The other roles held in this organization are replaced, never added to. Other organizations are not touched.
        const replaced = roleRows.filter((role) => role.status === 'active' && role.role_code !== 'org_admin');
        const holdsThem = membership?.status === 'active' && replaced.length > 0;
        if (holdsThem && !replaceRoles) {
          throw new AppError({ statusCode: 409, code: 'ROLE_REPLACEMENT_REQUIRED', message: 'This person holds other roles here. Confirm that they are replaced.', details: replaced.map((role) => ({ field: 'roles', issue: role.role_code })) });
        }
        if (holdsThem && !cleanReason) throw invalidInput();
        let membershipId = membership?.id;
        let bumpPermissionVersion = false;
        if (!membership) {
          const insert = await repository.insertOrgMembership(tx, {
            userId: targetUser.id,
            organizationId: organization.id,
            assignedByUserId: liveContext.user.id,
          });
          membershipId = insert.insertId;
        } else if (membership.status !== 'active') {
          await repository.reactivateOrgMembership(tx, {
            membershipId: membership.id,
            assignedByUserId: liveContext.user.id,
          });
        } else {
          bumpPermissionVersion = true;
        }
        for (const role of replaced) {
          await repository.revokeMembershipRoleById(tx, { roleId: role.id, actorUserId: liveContext.user.id });
        }
        if (replaced.length > 0) {
          await releaseRemovedRoleDuties(tx, {
            organizationId: organization.id,
            membershipId,
            userId: targetUser.id,
            actorUserId: liveContext.user.id,
            removed: replaced.map((role) => role.role_code),
            remaining: new Set(['org_admin']),
            reason: cleanReason || 'Appointed Organization Admin',
          }, repository);
        }
        const existingAdminRole = roleRows.find((role) => role.role_code === 'org_admin');
        if (existingAdminRole?.status === 'active') {
          throw new AppError({ statusCode: 409, code: 'DUPLICATE_ORG_ADMIN', message: 'User is already an active Organization Admin' });
        }
        if (existingAdminRole) {
          await repository.reactivateMembershipRoleById(tx, {
            roleId: existingAdminRole.id,
            actorUserId: liveContext.user.id,
            requireRevoked: false,
          });
        } else {
          await repository.insertMembershipRole(tx, {
            membershipId,
            roleCode: 'org_admin',
            assignedByUserId: liveContext.user.id,
            includeTimestamps: false,
          });
        }
        await repository.ensureOnboardingProgress(tx, {
          userId: targetUser.id,
          programKey: `learnloop-core:org:${organization.id}:org_admin`,
        });
        if (bumpPermissionVersion) {
          await repository.incrementOrgMembershipPermissionVersion(tx, { membershipId });
        }
        await notifier.notify(tx, {
          event: membership?.status === 'active' ? 'ORG_ROLES_CHANGED' : 'ORG_MEMBER_ADDED',
          to: targetUser.id,
          actorUserId: liveContext.user.id,
          organizationId: organization.id,
          params: membership?.status === 'active'
            ? { added: ['org_admin'], removed: replaced.map((role) => role.role_code), roles: ['org_admin'] }
            : { roles: ['org_admin'] },
        });
        return {
          statusCode: 200,
          data: { organizationId: organization.public_id, userId: targetUser.public_id, roleCode: 'ORG_ADMIN', membershipStatus: 'active' },
          auditOverrides: {
            organizationId: organization.id,
            targetType: 'org_membership',
            targetRef: String(membershipId),
            reasonText: cleanReason || null,
            metadata: { action: 'assign_org_admin', organizationPublicId: organization.public_id, rolesBefore: replaced.map((role) => role.role_code), rolesAfter: ['org_admin'] },
          },
        };
      },
      auditEvent: {
        requestId: requestId ?? null,
        actionCode: 'PLATFORM_ORG_ADMIN_ASSIGNED',
        targetType: 'organization',
        targetRef: organizationPublicId,
        outcome: 'success',
      },
      retrySafe: false,
    });
  }

  /**
   * only a Platform Admin replaces or removes an Organization Admin. An approved organization
   * keeps at least one active, verified admin. Other roles of the same person are left as they are.
   */
  async function revokeOrgAdmin({ authContext, organizationPublicId, targetUserPublicId, reason, requestId, stepUpPassword, communityOwnerSuccessors = [] }) {
    requireStepUp(stepUpPassword);
    if (!UUID_PATTERN.test(String(organizationPublicId ?? '')) || !UUID_PATTERN.test(String(targetUserPublicId ?? ''))) throw invalidInput();
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason || cleanReason.length > 500) throw invalidInput();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async () => ({}),
      lockAuthorizedResources: async ({ tx }) => {
        const organization = await repository.lockOrganizationByPublicIdForUpdate(tx, organizationPublicId);
        const actor = await loadActor(tx, authContext.userId, { lock: true });
        if (!organization) return { user: actor, orgScope: null, organization: null, admins: [], target: null };
        const admins = await repository.lockActiveOrgAdminsForUpdate(tx, organization.id);
        return { user: actor, orgScope: null, organization, admins, target: admins.find((row) => row.public_id === targetUserPublicId) ?? null };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyStepUpInsideTransaction(tx, liveContext.user.id, stepUpPassword);
        const { organization, admins, target } = liveContext;
        if (!organization || !target) throw resourceNotFound();
        const refused = await assertUnaffiliated(tx, organization.id, liveContext.user.id);
        if (refused) return refused;
        const successor = admins.some((row) => row.role_id !== target.role_id && row.user_status === 'active' && row.email_verified_at !== null);
        if (organization.status !== 'draft' && !successor) {
          throw new AppError({ statusCode: 409, code: 'LAST_ORG_ADMIN_PROTECTED', message: 'Appoint another active Organization Admin first', details: [{ field: 'organization', issue: 'LAST_ORG_ADMIN', message: organization.name ?? '' }].filter((item) => item.message) });
        }
        await repository.revokeMembershipRoleById(tx, { roleId: target.role_id, actorUserId: liveContext.user.id });
        const others = await repository.findActiveMembershipRolesUnorderedForShare(tx, target.membership_id);
        if (!others.some((row) => row.role_code === 'instructor' || row.role_code === 'mentor')) {
          await repository.unassignSupportCasesForHandler(tx, { organizationId: organization.id, userId: target.user_id });
        }
        if (others.length === 0) {
          // No role left: the membership ends with the same clean-up as removing any member.
          await releaseMembership(tx, {
            orgId: organization.id,
            targetId: target.user_id,
            memberId: target.membership_id,
            actorUserId: liveContext.user.id,
            reason: cleanReason,
            successors: communityOwnerSuccessors,
            requestId: requestId ?? null,
          }, repository, endGroupMemberships);
        } else {
          if (!hasInternalOrgRole(others.map((row) => row.role_code))) {
            await endGroupMemberships({
              tx, userId: target.user_id, organizationId: organization.id, successors: communityOwnerSuccessors,
              actorUserId: liveContext.user.id, requestId: requestId ?? null, cause: { cause: 'org_role_changed' },
            });
          }
          await repository.incrementOrgMembershipPermissionVersion(tx, { membershipId: target.membership_id });
        }
        await notifier.notify(tx, {
          event: others.length === 0 ? 'ORG_MEMBER_REMOVED' : 'ORG_ROLES_CHANGED',
          to: target.user_id,
          actorUserId: liveContext.user.id,
          organizationId: organization.id,
          params: others.length === 0 ? {} : { added: [], removed: ['org_admin'], roles: others.map((row) => row.role_code) },
        });
        return {
          statusCode: 200,
          data: { organizationId: organization.public_id, userId: target.public_id, roleCode: 'ORG_ADMIN', membershipStatus: others.length === 0 ? 'revoked' : 'active' },
          auditOverrides: { organizationId: organization.id, targetType: 'org_membership', targetRef: String(target.membership_id), reasonText: cleanReason, metadata: { action: 'revoke_org_admin', organizationPublicId: organization.public_id } },
        };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: 'PLATFORM_ORG_ADMIN_REVOKED', targetType: 'organization', targetRef: organizationPublicId, outcome: 'success', reasonText: cleanReason },
      retrySafe: false,
    });
  }

  return Object.freeze({ createDraft, setStatus, assignOrgAdmin, revokeOrgAdmin });
}
