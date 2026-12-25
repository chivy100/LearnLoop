import { randomUUID } from 'node:crypto';
import { AppError } from '../../http/error-envelope.js';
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

async function loadUserAndRoles(tx, userId, lock = false) {
  const [rows] = await tx.execute(
    `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [userId],
  );
  const user = mapUser(rows[0]);
  if (!user) return null;
  const [roles] = await tx.execute(
    `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC${lock ? ' FOR UPDATE' : ''}`,
    [user.id],
  );
  return { ...user, platformRoles: roles.map((row) => row.role_code) };
}

export function createAccountLifecycleService({ coordinator, verifyStepUp = verifyTransactionalPasswordStepUp } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') throw new Error('Account lifecycle requires the shared authorization transaction coordinator');
  if (typeof verifyStepUp !== 'function') throw new Error('Account lifecycle requires transactional password step-up');

  async function verifyPassword(tx, userId, password) {
    if (typeof password !== 'string' || password.length === 0) throw invalidInput('Password confirmation is required');
    if (await verifyStepUp({ tx, userId, password }) !== true) {
      throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
    }
  }

  async function resolveResources(tx, targetUserId, targetUserPublicId) {
    const [targetRows] = targetUserPublicId
      ? await tx.execute('SELECT id, public_id FROM users WHERE public_id = ? LIMIT 1', [targetUserPublicId])
      : await tx.execute('SELECT id, public_id FROM users WHERE id = ? LIMIT 1', [targetUserId]);
    const target = targetRows[0] ?? null;
    if (!target) return { target: null, organizationIds: [], relatedUserIds: [], platformAdminIds: [] };
    const [orgRows] = await tx.execute(
      `SELECT DISTINCT om.organization_id FROM org_memberships om
       JOIN membership_roles mr ON mr.org_membership_id = om.id
       WHERE om.user_id = ? AND om.status = 'active' AND mr.role_code = 'org_admin' AND mr.status = 'active'
       ORDER BY om.organization_id ASC`,
      [target.id],
    );
    const organizationIds = orgRows.map((row) => String(row.organization_id));
    let relatedUserIds = [];
    if (organizationIds.length) {
      const [memberRows] = await tx.execute(
        `SELECT DISTINCT user_id FROM org_memberships WHERE organization_id IN (${organizationIds.map(() => '?').join(', ')}) AND status = 'active' ORDER BY user_id ASC`,
        organizationIds,
      );
      relatedUserIds = memberRows.map((row) => String(row.user_id));
    }
    const [platformRows] = await tx.execute(
      "SELECT DISTINCT user_id FROM platform_role_grants WHERE role_code = 'platform_admin' AND status = 'active' ORDER BY user_id ASC",
    );
    return { target, organizationIds, relatedUserIds, platformAdminIds: platformRows.map((row) => String(row.user_id)) };
  }

  async function lockResources(tx, actorUserId, resources) {
    let organizations = [];
    if (resources.organizationIds.length) {
      const [rows] = await tx.execute(
        `SELECT id, public_id, status FROM organizations WHERE id IN (${resources.organizationIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
        resources.organizationIds,
      );
      organizations = rows;
    }
    const userIds = [...new Set([String(actorUserId), String(resources.target.id), ...resources.relatedUserIds, ...resources.platformAdminIds])].sort(compareIds);
    const [userRows] = await tx.execute(
      `SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (${userIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
      userIds,
    );
    const users = new Map(userRows.map((row) => [String(row.id), row]));
    const orgMemberships = [];
    const orgRoles = [];
    if (resources.organizationIds.length) {
      const [membershipRows] = await tx.execute(
        `SELECT id, user_id, organization_id, status FROM org_memberships WHERE organization_id IN (${resources.organizationIds.map(() => '?').join(', ')}) AND status = 'active' ORDER BY id ASC FOR UPDATE`,
        resources.organizationIds,
      );
      orgMemberships.push(...membershipRows);
      if (membershipRows.length) {
        const ids = membershipRows.map((row) => String(row.id));
        const [roleRows] = await tx.execute(
          `SELECT id, org_membership_id, role_code, status FROM membership_roles WHERE org_membership_id IN (${ids.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
          ids,
        );
        orgRoles.push(...roleRows);
      }
    }
    // Re-check active Org Admin memberships under lock after locking users.
    // If a concurrent assignOrgAdmin committed after unlocked resolveResources, abort cleanly
    // before any mutation so Last Active Org Admin protection can never be bypassed.
    const [currentAdminOrgRows] = await tx.execute(
      `SELECT DISTINCT om.organization_id FROM org_memberships om
       JOIN membership_roles mr ON mr.org_membership_id = om.id
       WHERE om.user_id = ? AND om.status = 'active' AND mr.role_code = 'org_admin' AND mr.status = 'active'
       ORDER BY om.organization_id ASC FOR SHARE`,
      [resources.target.id],
    );
    const resolvedOrgIds = new Set(resources.organizationIds.map(String));
    if (currentAdminOrgRows.some((row) => !resolvedOrgIds.has(String(row.organization_id)))) {
      throw conflict('RESOURCE_CONFLICT', 'Account organization administrator scope changed concurrently; please retry');
    }
    const [platformRoles] = await tx.execute(
      "SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code = 'platform_admin' ORDER BY user_id ASC, id ASC FOR UPDATE",
    );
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

  async function revokeSessions(tx, userId, { deleteRows = false } = {}) {
    if (deleteRows) {
      // Move rows out of the `rotated` state before clearing its required self-FK pointer.
      await tx.execute("UPDATE auth_sessions SET status = 'revoked', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)), revoke_reason = 'account_closed' WHERE user_id = ? AND status IN ('active', 'rotated')", [userId]);
      await tx.execute('UPDATE auth_sessions SET replaced_by_session_id = NULL WHERE user_id = ?', [userId]);
      await tx.execute('DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
    } else {
      await tx.execute("UPDATE auth_sessions SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), revoke_reason = 'account_status_change' WHERE user_id = ? AND status IN ('active', 'rotated')", [userId]);
    }
  }

  async function redactPersonalData(tx, userId) {
    await tx.execute("UPDATE consent_records SET status = 'revoked', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)) WHERE (owner_user_id = ? OR grantee_user_id = ?) AND status = 'active'", [userId, userId]);
    await tx.execute('DELETE FROM learning_journals WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM watchlists WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM roadmaps WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM career_goals WHERE owner_user_id = ?', [userId]);
    await tx.execute('DELETE FROM learner_profiles WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM user_contextual_dismissals WHERE user_id = ?', [userId]);
    await tx.execute('DELETE FROM user_onboarding_progress WHERE user_id = ?', [userId]);
    await tx.execute('UPDATE learning_pulses SET notes = NULL WHERE user_id = ?', [userId]);
    await tx.execute('UPDATE membership_scoped_shares SET share_status = \'revoked\', revoked_at = COALESCE(revoked_at, UTC_TIMESTAMP(3)) WHERE owner_user_id = ? AND share_status = \'active\'', [userId]);
    await tx.execute('UPDATE skill_evidence_reviews SET evidence_url_snapshot = NULL, snapshot_redacted_at = UTC_TIMESTAMP(3) WHERE owner_user_id = ? AND evidence_url_snapshot IS NOT NULL', [userId]);
    await tx.execute(
      `UPDATE skill_evidence se SET evidence_url = NULL, redaction_state = 'redacted', redacted_at = UTC_TIMESTAMP(3),
       redaction_reason = 'account_closed', status = 'withdrawn', withdrawn_at = COALESCE(withdrawn_at, UTC_TIMESTAMP(3))
       WHERE se.owner_user_id = ? AND EXISTS (SELECT 1 FROM skill_evidence_reviews r WHERE r.skill_evidence_id = se.id)`,
      [userId],
    );
    await tx.execute(
      `DELETE FROM skill_evidence WHERE owner_user_id = ?
       AND NOT EXISTS (SELECT 1 FROM skill_evidence_reviews r WHERE r.skill_evidence_id = skill_evidence.id)`,
      [userId],
    );
    await tx.execute('DELETE FROM skill_check_attempts WHERE owner_user_id = ?', [userId]);
    await tx.execute(
      `DELETE FROM user_skills WHERE owner_user_id = ?
       AND NOT EXISTS (SELECT 1 FROM skill_evidence e WHERE e.user_skill_id = user_skills.id)
       AND NOT EXISTS (SELECT 1 FROM skill_check_attempts a WHERE a.user_skill_id = user_skills.id)`,
      [userId],
    );
  }

  async function finalClose(tx, { target, actorUserId, reason, requestId, deletionSource }) {
    await revokeSessions(tx, target.id, { deleteRows: true });
    await tx.execute('DELETE FROM user_security_tokens WHERE user_id = ?', [target.id]);
    await tx.execute('DELETE FROM credentials WHERE user_id = ?', [target.id]);
    await redactPersonalData(tx, target.id);
    await tx.execute("UPDATE org_memberships SET status = 'revoked', permission_version = permission_version + 1, revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), revoke_reason = ?, updated_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'active'", [actorUserId, reason, target.id]);
    await tx.execute(
      `UPDATE membership_roles mr
       JOIN org_memberships om ON om.id = mr.org_membership_id
       SET mr.status = 'revoked', mr.revoked_by_user_id = ?, mr.revoked_at = UTC_TIMESTAMP(3), mr.updated_at = UTC_TIMESTAMP(3)
       WHERE om.user_id = ? AND mr.status = 'active'`,
      [actorUserId, target.id],
    );
    await tx.execute("UPDATE platform_role_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'active'", [actorUserId, target.id]);
    await tx.execute(
      `UPDATE users SET email_normalized = ?, email_display = '[Deleted]', display_name = '[Deleted User]',
       status = 'disabled_pseudonymized', token_version = token_version + 1,
       pseudonymized_at = UTC_TIMESTAMP(3), deletion_source = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
      [`deleted_${target.publicId}@invalid.local`, deletionSource, target.id],
    );
    await tx.execute(
      `INSERT INTO account_status_history (user_id, previous_status, new_status, actor_user_id, reason_text, request_id)
       VALUES (?, ?, 'disabled_pseudonymized', ?, ?, ?)`,
      [target.id, target.status, actorUserId, reason, requestId],
    );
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
          await tx.execute(
            'INSERT INTO account_security_incidents (public_id, user_id, incident_ref, reason, opened_by_user_id, opened_at) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))',
            [randomUUID(), target.id, incident, cleanReason, liveContext.user.id],
          );
        }
        if (closing) await finalClose(tx, { target, actorUserId: liveContext.user.id, reason: cleanReason, requestId: eventId, deletionSource: 'platform_admin' });
        else {
          await revokeSessions(tx, target.id);
          await tx.execute("UPDATE users SET status = ?, suspended_at = CASE WHEN ? = 'suspended' THEN UTC_TIMESTAMP(3) ELSE NULL END, token_version = token_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?", [status, status, target.id]);
          await tx.execute('INSERT INTO account_status_history (user_id, previous_status, new_status, actor_user_id, reason_text, request_id) VALUES (?, ?, ?, ?, ?, ?)', [target.id, target.status, status, liveContext.user.id, cleanReason, requestId]);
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
