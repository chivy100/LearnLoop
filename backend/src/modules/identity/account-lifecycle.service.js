import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { createAccountLifecycleRepository } from './account-lifecycle.repository.js';
import { normalizeTokenVersionDecimal } from './jwt.service.js';
import { verifyTransactionalPasswordStepUp } from './transactional-password-step-up.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TRANSITIONS = new Set(['active:suspended', 'suspended:active', 'active:disabled_pseudonymized', 'suspended:disabled_pseudonymized']);
const MAX_COMMUNITY_OWNER_SUCCESSORS = 100;

function invalidInput(message = 'Account lifecycle input is invalid') {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message });
}

function normalizeCommunityOwnerSuccessors(input) {
  if (input === undefined) return Object.freeze([]);
  if (!Array.isArray(input)) throw invalidInput('communityOwnerSuccessors must be an array');
  if (input.length > MAX_COMMUNITY_OWNER_SUCCESSORS) {
    throw invalidInput(`communityOwnerSuccessors must not exceed ${MAX_COMMUNITY_OWNER_SUCCESSORS} entries`);
  }
  const seenGroups = new Set();
  const normalized = [];
  for (const entry of input) {
    if (
      !entry
      || typeof entry !== 'object'
      || Array.isArray(entry)
      || Object.keys(entry).length !== 2
      || !Object.hasOwn(entry, 'groupPublicId')
      || !Object.hasOwn(entry, 'successorUserPublicId')
      || typeof entry.groupPublicId !== 'string'
      || typeof entry.successorUserPublicId !== 'string'
      || !UUID_PATTERN.test(entry.groupPublicId)
      || !UUID_PATTERN.test(entry.successorUserPublicId)
    ) {
      throw invalidInput('Each communityOwnerSuccessors entry must contain valid groupPublicId and successorUserPublicId UUID strings');
    }
    const groupPublicId = entry.groupPublicId.toLowerCase();
    const successorUserPublicId = entry.successorUserPublicId.toLowerCase();
    if (seenGroups.has(groupPublicId)) {
      throw invalidInput('Duplicate groupPublicId in communityOwnerSuccessors');
    }
    seenGroups.add(groupPublicId);
    normalized.push(Object.freeze({ groupPublicId, successorUserPublicId }));
  }
  return Object.freeze(normalized);
}

function notFound() {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'User account not found' });
}

function conflict(code, message) {
  return new AppError({ statusCode: 409, code, message });
}

function compareIds(left, right) {
  return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0;
}

function mapUser(row) {
  if (!row) return null;
  return { id: String(row.id), publicId: row.public_id, status: row.status, tokenVersion: normalizeTokenVersionDecimal(row.token_version) };
}

export function createAccountLifecycleService({
  coordinator,
  verifyStepUp = verifyTransactionalPasswordStepUp,
  repository = createAccountLifecycleRepository(),
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') throw new Error('Account lifecycle requires the shared authorization transaction coordinator');
  if (typeof verifyStepUp !== 'function') throw new Error('Account lifecycle requires transactional password step-up');
  if (!repository || typeof repository.findUserById !== 'function') throw new Error('Account lifecycle requires a repository');

  async function loadUserAndRoles(tx, userId, lock = false) {
    const user = mapUser(await repository.findUserById(tx, userId, { lock }));
    if (!user) return null;
    const platformRoles = await repository.findActivePlatformRolesByUserId(tx, user.id, { lock });
    return { ...user, platformRoles };
  }

  async function verifyPassword(tx, userId, password) {
    if (typeof password !== 'string' || password.length === 0) throw invalidInput('Password confirmation is required');
    const stepUpInput = verifyStepUp === verifyTransactionalPasswordStepUp
      ? { tx, userId, password, repository }
      : { tx, userId, password };
    if (await verifyStepUp(stepUpInput) !== true) {
      throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
    }
  }

  async function resolveResources(tx, targetUserId, targetUserPublicId) {
    const target = targetUserPublicId
      ? await repository.findUserRefByPublicId(tx, targetUserPublicId)
      : await repository.findUserRefById(tx, targetUserId);
    if (!target) return { target: null, organizationIds: [], relatedUserIds: [], platformAdminIds: [] };
    const organizationIds = await repository.findActiveOrgAdminOrganizationIdsByUserId(tx, target.id);
    const relatedUserIds = organizationIds.length
      ? await repository.findActiveMemberUserIdsByOrganizationIds(tx, organizationIds)
      : [];
    const platformAdminIds = await repository.findActivePlatformAdminUserIds(tx);
    return { target, organizationIds, relatedUserIds, platformAdminIds };
  }

  async function lockResources(tx, actorUserId, resources) {
    const organizations = resources.organizationIds.length
      ? await repository.lockOrganizationsByIds(tx, resources.organizationIds)
      : [];
    const userIds = [...new Set([String(actorUserId), String(resources.target.id), ...resources.relatedUserIds, ...resources.platformAdminIds])].sort(compareIds);
    const userRows = await repository.lockUsersByIds(tx, userIds);
    const users = new Map(userRows.map((row) => [String(row.id), row]));
    const orgMemberships = [];
    const orgRoles = [];
    if (resources.organizationIds.length) {
      const membershipRows = await repository.lockActiveOrgMembershipsByOrganizationIds(tx, resources.organizationIds);
      orgMemberships.push(...membershipRows);
      if (membershipRows.length) {
        const ids = membershipRows.map((row) => String(row.id));
        const roleRows = await repository.lockMembershipRolesByMembershipIds(tx, ids);
        orgRoles.push(...roleRows);
      }
    }
    // Re-check active Org Admin memberships under lock after locking users.
    // If a concurrent assignOrgAdmin committed after unlocked resolveResources, abort cleanly
    // before any mutation so Last Active Org Admin protection can never be bypassed.
    const currentAdminOrgIds = await repository.findActiveOrgAdminOrganizationIdsByUserId(tx, resources.target.id, { lockShare: true });
    const resolvedOrgIds = new Set(resources.organizationIds.map(String));
    if (currentAdminOrgIds.some((orgId) => !resolvedOrgIds.has(orgId))) {
      throw conflict('RESOURCE_CONFLICT', 'Account organization administrator scope changed concurrently; please retry');
    }
    const platformRoles = await repository.lockPlatformAdminRoleGrants(tx);
    return {
      actor: await loadUserAndRoles(tx, actorUserId, true),
      target: mapUser(users.get(String(resources.target.id))),
      targetRow: users.get(String(resources.target.id)) ?? null,
      organizations,
      orgMemberships,
      orgRoles,
      platformRoles,
      users,
    };
  }

  function assertLastAdminInvariants(locked, targetUserId, changesStatus, { selfDelete = false } = {}) {
    const targetId = String(targetUserId);
    const targetPlatformAdmin = locked.platformRoles.some((row) => String(row.user_id) === targetId && row.status === 'active');
    if (targetPlatformAdmin && changesStatus) {
      const otherActivePlatformAdminIds = new Set(
        locked.platformRoles
          .filter((row) => row.status === 'active' && String(row.user_id) !== targetId)
          .map((row) => String(row.user_id))
          .filter((id) => locked.users.get(id)?.status === 'active' && locked.users.get(id)?.email_verified_at != null),
      );
      if (otherActivePlatformAdminIds.size === 0) {
        throw conflict(selfDelete ? 'LAST_ADMIN_PROTECTED' : 'LAST_PLATFORM_ADMIN_PROTECTED', 'The last active Platform Admin cannot be suspended or closed');
      }
    }

    const targetAdminMemberships = locked.orgMemberships.filter((membership) => String(membership.user_id) === targetId
      && locked.orgRoles.some((role) => String(role.org_membership_id) === String(membership.id) && role.role_code === 'org_admin' && role.status === 'active'));
    for (const targetMembership of targetAdminMemberships) {
      const otherEligible = locked.orgMemberships.some((membership) => String(membership.organization_id) === String(targetMembership.organization_id)
        && String(membership.user_id) !== targetId
        && membership.status === 'active'
        && locked.users.get(String(membership.user_id))?.status === 'active'
        && locked.users.get(String(membership.user_id))?.email_verified_at !== null
        && locked.orgRoles.some((role) => String(role.org_membership_id) === String(membership.id) && role.role_code === 'org_admin' && role.status === 'active'));
      if (!otherEligible && changesStatus) throw conflict(selfDelete ? 'LAST_ADMIN_PROTECTED' : 'LAST_ORG_ADMIN_PROTECTED', 'The last active Organization Admin cannot be suspended or closed');
    }
  }

  async function finalClose(tx, { target, actorUserId, reason, requestId, deletionSource }) {
    await repository.revokeAndDeleteSessions(tx, target.id);
    await repository.deleteUserSecurityTokens(tx, target.id);
    await repository.deleteCredentials(tx, target.id);
    await repository.redactPersonalData(tx, target.id);
    await repository.revokeActiveOrgMemberships(tx, { actorUserId, reason, userId: target.id });
    await repository.revokeActiveMembershipRolesByUserId(tx, { actorUserId, userId: target.id });
    await repository.revokeActivePlatformRoleGrantsByUserId(tx, { actorUserId, userId: target.id });
    await repository.pseudonymizeUser(tx, {
      emailNormalized: `deleted_${target.publicId}@invalid.local`,
      deletionSource,
      userId: target.id,
    });
    await repository.insertAccountStatusHistory(tx, {
      userId: target.id,
      previousStatus: target.status,
      newStatus: 'disabled_pseudonymized',
      actorUserId,
      reason,
      requestId,
    });
  }

  const holdsAdminRole = (locked, userId) => locked.platformRoles.some((row) => String(row.user_id) === String(userId) && row.status === 'active');
  const roleFirst = () => conflict('PLATFORM_ROLE_MUST_BE_REVOKED', 'Take the Platform Admin role away through a role request before closing this account');

  async function changeStatus({ authContext, targetUserPublicId, status, reason, requestId = null, stepUpPassword, communityOwnerSuccessors = [], incidentRef = null }) {
    if (!authContext?.userId || !UUID_PATTERN.test(String(targetUserPublicId ?? '')) || !['active', 'suspended', 'disabled_pseudonymized'].includes(status)) throw invalidInput();
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason || cleanReason.length > 500 || /[\u0000-\u001F\u007F]/u.test(cleanReason)) throw invalidInput('A valid reason is required');
    if (typeof stepUpPassword !== 'string' || stepUpPassword.length === 0) throw invalidInput('Password confirmation is required');
    const normalizedSuccessors = normalizeCommunityOwnerSuccessors(communityOwnerSuccessors);
    if (normalizedSuccessors.length > 0 && status !== 'disabled_pseudonymized') {
      throw invalidInput('communityOwnerSuccessors is only allowed when closing an account');
    }
    const eventId = UUID_PATTERN.test(String(requestId ?? '')) ? requestId : randomUUID();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadUserAndRoles(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => resolveResources(tx, null, targetUserPublicId),
      lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
        if (!authorizedResources?.target) return { user: await loadUserAndRoles(tx, liveContext.user.id, true), orgScope: null, target: null };
        const locked = await lockResources(tx, liveContext.user.id, authorizedResources);
        return { user: locked.actor, orgScope: null, target: locked.target, locked };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyPassword(tx, liveContext.user.id, stepUpPassword);
        const target = liveContext.target;
        if (!target || target.publicId !== targetUserPublicId) throw notFound();
        if (!ALLOWED_TRANSITIONS.has(`${target.status}:${status}`)) throw conflict('INVALID_STATE_TRANSITION', 'Account status transition is not allowed');
        const closing = status === 'disabled_pseudonymized';
        assertLastAdminInvariants(liveContext.locked, target.id, status !== 'active');
        // Locking a Platform Admin's account is for a real security incident only: it is recorded and someone else reviews it.
        const lockingAdmin = status === 'suspended' && holdsAdminRole(liveContext.locked, target.id);
        if (closing && holdsAdminRole(liveContext.locked, target.id)) throw roleFirst();
        const incident = typeof incidentRef === 'string' ? incidentRef.trim() : '';
        if (lockingAdmin) {
          if (incident.length < 3 || incident.length > 100) throw conflict('SECURITY_INCIDENT_REQUIRED', 'A security incident number is required to lock a Platform Admin');
          await repository.insertAccountSecurityIncident(tx, {
            publicId: randomUUID(),
            userId: target.id,
            incidentRef: incident,
            reason: cleanReason,
            openedByUserId: liveContext.user.id,
          });
        }
        if (closing) await finalClose(tx, { target, actorUserId: liveContext.user.id, reason: cleanReason, requestId: eventId, deletionSource: 'platform_admin' });
        else {
          await repository.revokeActiveAndRotatedSessions(tx, target.id);
          if (status === 'suspended') {
            await repository.revokeUserSecurityTokens(tx, target.id);
          }
          await repository.updateUserStatus(tx, { status, userId: target.id });
          await repository.insertAccountStatusHistory(tx, {
            userId: target.id,
            previousStatus: target.status,
            newStatus: status,
            actorUserId: liveContext.user.id,
            reason: cleanReason,
            requestId,
          });
        }
        return { statusCode: 200, data: { userId: target.publicId, status }, accountClosureTransition: closing, accountClosure: closing ? { userId: target.id } : undefined, auditOverrides: { targetType: 'user', targetRef: target.publicId, reasonText: null, metadata: { previousStatus: target.status, status } } };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: status === 'disabled_pseudonymized' ? 'ACCOUNT_DISABLED_PSEUDONYMIZED' : 'ACCOUNT_STATUS_CHANGED', targetType: 'user', targetRef: targetUserPublicId, outcome: 'success', reasonText: null },
      accountClosure: status === 'disabled_pseudonymized' ? { eventId, source: 'platform_admin', communityOwnerSuccessors: normalizedSuccessors } : null,
      retrySafe: false,
    });
  }

  async function selfDelete({ authContext, confirmation, currentPassword, requestId = null }) {
    if (!authContext?.userId || confirmation !== true || typeof currentPassword !== 'string' || currentPassword.length === 0) throw invalidInput('Confirm account closure and enter your current password');
    const eventId = UUID_PATTERN.test(String(requestId ?? '')) ? requestId : randomUUID();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadUserAndRoles(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => resolveResources(tx, authContext.userId, null),
      lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
        const locked = await lockResources(tx, liveContext.user.id, authorizedResources);
        return { user: locked.actor, orgScope: null, target: locked.target, locked };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyPassword(tx, liveContext.user.id, currentPassword);
        const target = liveContext.target;
        if (!target || String(target.id) !== String(authContext.userId)) throw notFound();
        if (target.status !== 'active') throw conflict('INVALID_STATE_TRANSITION', 'Only an active account can be closed');
        assertLastAdminInvariants(liveContext.locked, target.id, true, { selfDelete: true });
        if (holdsAdminRole(liveContext.locked, target.id)) throw roleFirst();
        await finalClose(tx, { target, actorUserId: target.id, reason: 'Account owner requested immediate closure', requestId: eventId, deletionSource: 'self_delete_conditional' });
        return { statusCode: 200, data: { status: 'disabled_pseudonymized' }, accountClosureTransition: true, auditOverrides: { targetType: 'user', targetRef: target.publicId, reasonText: 'Account owner requested immediate closure', metadata: { source: 'self_delete' } } };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: 'ACCOUNT_OWNER_SELF_CLOSED', targetType: 'user', targetRef: String(authContext.userId), outcome: 'success' },
      accountClosure: { eventId, userId: String(authContext.userId), source: 'self_delete', communityOwnerSuccessors: [] },
      retrySafe: false,
    });
  }

  return Object.freeze({ changeStatus, selfDelete });
}
