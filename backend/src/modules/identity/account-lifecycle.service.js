import { randomInt, randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import { createAccountLifecycleRepository } from './account-lifecycle.repository.js';
import { normalizeTokenVersionDecimal } from './jwt.service.js';
import { verifyTransactionalPasswordStepUp } from './transactional-password-step-up.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';
import { rejectAfterAuthorizedAudit } from '../trust-governance/authz-tx.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TRANSITIONS = new Set(['active:suspended', 'suspended:active']);
const CLOSABLE = new Set(['active', 'suspended']);
/** A closure request that nobody decides stops waiting after this many days, like a platform role request. */
export const CLOSURE_REQUEST_TTL_DAYS = 7;
const DECISIONS = Object.freeze({ reject: 'ACCOUNT_CLOSURE_REJECTED', cancel: 'ACCOUNT_CLOSURE_REQUEST_CANCELLED' });
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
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

function conflict(code, message, details) {
  return new AppError({ statusCode: 409, code, message, details });
}

/** The organizations or groups a refusal is about, so that the screen can name them. */
const named = (field, issue, names) => names.map((name) => ({ field, issue, message: String(name) }));

/** A number people can read out: the date, then six letters and digits without look-alikes. */
function newIncidentCode(now = new Date()) {
  const tail = Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  return `SC-${now.toISOString().slice(0, 10).replaceAll('-', '')}-${tail}`;
}

function cleanReasonText(reason) {
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (!text || text.length > 500 || /[\u0000-\u001F\u007F]/u.test(text)) throw invalidInput('A valid reason is required');
  return text;
}

function storedSuccessors(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed : [];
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
  notifier = createNotificationWriter(),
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
    const left = [];
    for (const targetMembership of targetAdminMemberships) {
      const otherEligible = locked.orgMemberships.some((membership) => String(membership.organization_id) === String(targetMembership.organization_id)
        && String(membership.user_id) !== targetId
        && membership.status === 'active'
        && locked.users.get(String(membership.user_id))?.status === 'active'
        && locked.users.get(String(membership.user_id))?.email_verified_at !== null
        && locked.orgRoles.some((role) => String(role.org_membership_id) === String(membership.id) && role.role_code === 'org_admin' && role.status === 'active'));
      if (!otherEligible) left.push(String(targetMembership.organization_id));
    }
    if (left.length === 0 || !changesStatus) return;
    const names = locked.organizations.filter((row) => left.includes(String(row.id))).map((row) => row.name ?? '').filter(Boolean);
    throw conflict(
      selfDelete ? 'LAST_ADMIN_PROTECTED' : 'LAST_ORG_ADMIN_PROTECTED',
      'The last active Organization Admin cannot be suspended or closed',
      named('organization', 'LAST_ORG_ADMIN', names),
    );
  }

  /** Active, verified Platform Admins other than the given people. */
  function otherActiveAdmins(locked, excludedIds) {
    const excluded = new Set(excludedIds.map(String));
    return [...new Set(locked.platformRoles.filter((row) => row.status === 'active').map((row) => String(row.user_id)))]
      .filter((id) => !excluded.has(id) && locked.users.get(id)?.status === 'active' && locked.users.get(id)?.email_verified_at != null);
  }

  /** The person who asked learns how their request ended. */
  const tellRequester = (tx, request, status, actorUserId) => notifier.notify(tx, {
    event: 'ACCOUNT_CLOSURE_DECIDED', to: request.requested_by_user_id, actorUserId, params: { status },
  });

  async function finalClose(tx, { target, actorUserId, reason, requestId, deletionSource }) {
    // A request to close this account has nothing left to decide.
    const waiting = await repository.findPendingClosureRequest(tx, target.id, { lock: true });
    if (waiting?.requested_by_user_id) {
      await repository.finishClosureRequest(tx, { id: waiting.id, status: 'cancelled' });
      await tellRequester(tx, waiting, 'closed_by_owner', actorUserId);
    }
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

  /** Runs as a live Platform Admin with the target account and everyone the last-admin rules look at locked. */
  function asAdminOnTarget({ authContext, resolve, action, auditEvent, accountClosure = null }) {
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadUserAndRoles(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => resolve(tx),
      lockAuthorizedResources: async ({ tx, liveContext, authorizedResources }) => {
        if (!authorizedResources?.target) return { user: await loadUserAndRoles(tx, liveContext.user.id, true), orgScope: null, target: null };
        const locked = await lockResources(tx, liveContext.user.id, authorizedResources);
        return { user: locked.actor, orgScope: null, target: locked.target, locked };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action,
      auditEvent,
      accountClosure,
      retrySafe: false,
    });
  }

  /** Locking and reopening stay a one-person act; closing goes through a request. */
  async function changeStatus({ authContext, targetUserPublicId, status, reason, requestId = null, stepUpPassword, externalRef = null }) {
    if (!authContext?.userId || !UUID_PATTERN.test(String(targetUserPublicId ?? '')) || !['active', 'suspended'].includes(status)) throw invalidInput();
    const cleanReason = cleanReasonText(reason);
    if (typeof stepUpPassword !== 'string' || stepUpPassword.length === 0) throw invalidInput('Password confirmation is required');
    const outsideRef = typeof externalRef === 'string' && externalRef.trim() ? externalRef.trim() : null;
    if (outsideRef && outsideRef.length > 100) throw invalidInput();
    return asAdminOnTarget({
      authContext,
      resolve: (tx) => resolveResources(tx, null, targetUserPublicId),
      action: async ({ tx, liveContext }) => {
        await verifyPassword(tx, liveContext.user.id, stepUpPassword);
        const target = liveContext.target;
        if (!target || target.publicId !== targetUserPublicId) throw notFound();
        if (!ALLOWED_TRANSITIONS.has(`${target.status}:${status}`)) throw conflict('INVALID_STATE_TRANSITION', 'Account status transition is not allowed');
        assertLastAdminInvariants(liveContext.locked, target.id, status !== 'active');
        // Locking a Platform Admin's account is for a real security incident only: it is recorded and someone else reviews it.
        const incidentCode = status === 'suspended' && holdsAdminRole(liveContext.locked, target.id) ? newIncidentCode() : null;
        if (incidentCode) {
          await repository.insertAccountSecurityIncident(tx, {
            publicId: randomUUID(),
            userId: target.id,
            incidentRef: incidentCode,
            externalRef: outsideRef,
            reason: cleanReason,
            openedByUserId: liveContext.user.id,
          });
          await notifier.notify(tx, {
            event: 'ACCOUNT_INCIDENT_WAITING',
            to: otherActiveAdmins(liveContext.locked, [liveContext.user.id, target.id]),
            actorUserId: liveContext.user.id,
          });
        }
        await repository.revokeActiveAndRotatedSessions(tx, target.id);
        if (status === 'suspended') await repository.revokeUserSecurityTokens(tx, target.id);
        await repository.updateUserStatus(tx, { status, userId: target.id });
        await repository.insertAccountStatusHistory(tx, {
          userId: target.id,
          previousStatus: target.status,
          newStatus: status,
          actorUserId: liveContext.user.id,
          reason: cleanReason,
          requestId,
        });
        // Read once the account can be used again: a locked account cannot sign in.
        await notifier.notify(tx, { event: status === 'active' ? 'ACCOUNT_REOPENED' : 'ACCOUNT_SUSPENDED', to: target.id, actorUserId: liveContext.user.id });
        return { statusCode: 200, data: { userId: target.publicId, status, ...(incidentCode && { incidentCode }) }, auditOverrides: { targetType: 'user', targetRef: target.publicId, reasonText: null, metadata: { previousStatus: target.status, status } } };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: status === 'active' ? 'ACCOUNT_REOPENED' : 'ACCOUNT_SUSPENDED', targetType: 'user', targetRef: targetUserPublicId, outcome: 'success', reasonText: null },
    });
  }

  const outcomeOf = (group) => {
    if (Number(group.otherOwners) > 0) return 'keep';
    return Number(group.candidates) > 0 ? 'transfer' : 'archive';
  };

  /** Everything that would make the closure impossible, checked before asking and again before closing. */
  function assertClosable(liveContext, target) {
    if (!CLOSABLE.has(target.status)) throw conflict('INVALID_STATE_TRANSITION', 'This account cannot be closed from its current state');
    assertLastAdminInvariants(liveContext.locked, target.id, true);
    if (holdsAdminRole(liveContext.locked, target.id)) throw roleFirst();
  }

  /** Closing someone else's account starts here: it is asked for, and another Platform Admin confirms. */
  async function requestClosure({ authContext, targetUserPublicId, reason, requestId = null, stepUpPassword, communityOwnerSuccessors = [] }) {
    if (!authContext?.userId || !UUID_PATTERN.test(String(targetUserPublicId ?? ''))) throw invalidInput();
    const cleanReason = cleanReasonText(reason);
    if (typeof stepUpPassword !== 'string' || stepUpPassword.length === 0) throw invalidInput('Password confirmation is required');
    const successors = normalizeCommunityOwnerSuccessors(communityOwnerSuccessors);
    return asAdminOnTarget({
      authContext,
      resolve: (tx) => resolveResources(tx, null, targetUserPublicId),
      action: async ({ tx, liveContext }) => {
        await verifyPassword(tx, liveContext.user.id, stepUpPassword);
        const target = liveContext.target;
        if (!target || target.publicId !== targetUserPublicId) throw notFound();
        assertClosable(liveContext, target);
        const deciders = otherActiveAdmins(liveContext.locked, [liveContext.user.id, target.id]);
        if (deciders.length === 0) throw conflict('QUORUM_UNAVAILABLE', 'Another active Platform Admin is needed to confirm this');
        const chosen = new Set(successors.map((entry) => entry.groupPublicId));
        const without = (await repository.listOwnedGroupsForClosure(tx, target.id))
          .filter((group) => outcomeOf(group) === 'transfer' && !chosen.has(String(group.groupId).toLowerCase()));
        if (without.length > 0) {
          throw conflict('GROUP_OWNER_SUCCESSOR_REQUIRED', 'Choose who takes over each study group first', named('communityOwnerSuccessors', 'GROUP_OWNER_SUCCESSOR_REQUIRED', without.map((group) => group.name)));
        }
        const earlier = await repository.findPendingClosureRequest(tx, target.id, { lock: true });
        if (earlier && Number(earlier.expired) !== 1) throw conflict('CLOSURE_ALREADY_REQUESTED', 'A request to close this account is already waiting');
        if (earlier) await repository.finishClosureRequest(tx, { id: earlier.id, status: 'cancelled' });
        const publicId = randomUUID();
        await repository.insertClosureRequest(tx, {
          publicId, targetUserId: target.id, requestedByUserId: liveContext.user.id, reason: cleanReason, successors, ttlDays: CLOSURE_REQUEST_TTL_DAYS,
        });
        await notifier.notify(tx, { event: 'ACCOUNT_CLOSURE_WAITING', to: deciders, actorUserId: liveContext.user.id });
        return { statusCode: 201, data: { requestId: publicId, status: 'pending' }, auditOverrides: { targetType: 'user', targetRef: target.publicId, reasonText: null, metadata: { closureRequestRef: publicId } } };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: 'ACCOUNT_CLOSURE_REQUESTED', targetType: 'user', targetRef: targetUserPublicId, outcome: 'success', reasonText: null },
    });
  }

  async function decideClosure({ authContext, requestPublicId, decision, stepUpPassword, requestId = null }) {
    if (!authContext?.userId || !UUID_PATTERN.test(String(requestPublicId ?? '')) || !['approve', 'reject', 'cancel'].includes(decision)) throw invalidInput();
    const approving = decision === 'approve';
    const eventId = UUID_PATTERN.test(String(requestId ?? '')) ? requestId : randomUUID();
    const missing = () => new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Request not found' });
    return asAdminOnTarget({
      authContext,
      resolve: async (tx) => {
        const request = await repository.findClosureRequestByPublicId(tx, requestPublicId);
        return request ? resolveResources(tx, request.target_user_id, null) : null;
      },
      action: async ({ tx, liveContext }) => {
        await verifyPassword(tx, liveContext.user.id, stepUpPassword);
        const target = liveContext.target;
        const request = target ? await repository.findClosureRequestByPublicId(tx, requestPublicId, { lock: true }) : null;
        if (!request || String(request.target_user_id) !== String(target.id)) throw missing();
        const actorId = String(liveContext.user.id);
        const requesterId = String(request.requested_by_user_id);
        const metadata = { closureRequestRef: request.public_id, decision };
        const refuse = (message) => rejectAfterAuthorizedAudit(new AppError({ statusCode: 403, code: 'RECUSAL_REQUIRED', message }), { outcome: 'denied', targetType: 'user', targetRef: target.publicId, metadata });
        if (decision === 'cancel' && requesterId !== actorId) return refuse('Only the person who asked can cancel this request');
        if (decision !== 'cancel' && requesterId === actorId) return refuse('The person who asked does not decide this request');
        if (decision !== 'cancel' && String(target.id) === actorId) return refuse('You cannot decide a request about your own account');
        if (request.status !== 'pending' || Number(request.expired) === 1) throw conflict('STATE_CONFLICT', 'This request is no longer waiting');
        if (!approving) {
          const status = decision === 'cancel' ? 'cancelled' : 'rejected';
          await repository.finishClosureRequest(tx, { id: request.id, status, decidedByUserId: actorId });
          await tellRequester(tx, request, status, actorId);
          return { statusCode: 200, data: { requestId: request.public_id, status }, auditOverrides: { targetType: 'user', targetRef: target.publicId, metadata } };
        }
        // The request stands only as long as the person who made it still runs the platform.
        if (!otherActiveAdmins(liveContext.locked, [actorId]).includes(requesterId)) throw conflict('REQUESTER_NOT_ADMIN', 'The person who asked is no longer an active Platform Admin');
        assertClosable(liveContext, target);
        await repository.finishClosureRequest(tx, { id: request.id, status: 'approved', decidedByUserId: actorId });
        await finalClose(tx, { target, actorUserId: actorId, reason: request.reason, requestId: eventId, deletionSource: 'platform_admin' });
        await tellRequester(tx, request, 'approved', actorId);
        return {
          statusCode: 200,
          data: { requestId: request.public_id, status: 'approved' },
          accountClosureTransition: true,
          accountClosure: { userId: target.id, communityOwnerSuccessors: storedSuccessors(request.successors_json) },
          auditOverrides: { targetType: 'user', targetRef: target.publicId, reasonText: null, metadata: { ...metadata, previousStatus: target.status, status: 'disabled_pseudonymized' } },
        };
      },
      auditEvent: { requestId: requestId ?? null, actionCode: approving ? 'ACCOUNT_DISABLED_PSEUDONYMIZED' : DECISIONS[decision], targetType: 'user', targetRef: requestPublicId, outcome: 'success', reasonText: null },
      accountClosure: approving ? { eventId, source: 'platform_admin', communityOwnerSuccessors: [] } : null,
    });
  }

  /** What closing would do, before anyone confirms: the owner sees their own account, a Platform Admin any account. */
  async function previewClosure({ authContext, targetUserPublicId = null }) {
    if (!authContext?.userId || (targetUserPublicId !== null && !UUID_PATTERN.test(String(targetUserPublicId)))) throw invalidInput();
    const self = targetUserPublicId === null;
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadUserAndRoles(tx, authContext.userId), orgScope: null }),
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, isMutation: false, ...(!self && { requiredPlatformRoles: ['platform_admin'] }) },
      action: async ({ tx, liveContext }) => {
        const ref = self ? liveContext.user : await repository.findUserRefByPublicId(tx, targetUserPublicId);
        const target = ref ? await loadUserAndRoles(tx, ref.id) : null;
        if (!target || target.status === 'disabled_pseudonymized') throw notFound();
        const groups = await repository.listOwnedGroupsForClosure(tx, target.id);
        const organizations = await repository.listOrganizationsForClosure(tx, target.id);
        const waiting = self ? null : await repository.findPendingClosureRequest(tx, target.id);
        return {
          holdsPlatformAdmin: target.platformRoles.includes('platform_admin'),
          groups: groups.map((group) => ({ groupId: group.groupId, name: group.name, outcome: outcomeOf(group) })),
          organizations: organizations.map((row) => {
            const roles = row.roles ? String(row.roles).split(',') : [];
            return { organizationId: row.organizationId, name: row.name, status: row.status, roles, onlyAdmin: roles.includes('org_admin') && Number(row.hasOtherAdmin) !== 1 };
          }),
          contentKept: await repository.countContentKeptAfterClosure(tx, target.id),
          waitingRequest: waiting && Number(waiting.expired) !== 1
            ? { requestedAt: waiting.requestedAt, expiresAt: waiting.expiresAt, requesterName: waiting.requesterName, mine: String(waiting.requested_by_user_id) === String(liveContext.user.id) }
            : null,
        };
      },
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

  return Object.freeze({ changeStatus, requestClosure, decideClosure, previewClosure, selfDelete });
}
