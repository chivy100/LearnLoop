import { parseListQuery, runListQuery } from '../../shared/list-query.js';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { assertOrgAdminAssignableRoles } from './permission-policy.js';
import { assertNotOwnAppointer, assertOrgRoleSet } from './role-policy.js';
import { parseOrgDirectAssignmentBody, parseOrgMembershipRevocationBody, parseOrgMembershipRolesUpdateBody, parseOrgShareBody } from './org-assignment.schemas.js';
import { revokeAllShares } from './share-grants.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';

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

async function loadUnLockedActorContext(exec, { actorUserId, organizationPublicId }) {
  const [organizationRows] = await exec.execute(
    'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
    [organizationPublicId],
  );
  const organization = organizationRows[0] ?? null;
  const [userRows] = await exec.execute(
    'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
    [actorUserId],
  );
  const user = userRows[0] ?? null;
  if (!organization) {
    return toOrganizationScope({ organization: null, user, membership: null, roles: [], organizationPublicId });
  }

  if (!user) {
    return toOrganizationScope({ organization, user: null, membership: null, roles: [], organizationPublicId });
  }

  const [membershipRows] = await exec.execute(
    `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    [organization.id, actorUserId],
  );
  const membership = membershipRows[0] ?? null;
  let roles = [];
  if (membership) {
    const [roleRows] = await exec.execute(
      "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC",
      [membership.id],
    );
    roles = roleRows.map((row) => row.role_code);
  }
  return toOrganizationScope({ organization, user, membership, roles, organizationPublicId });
}

async function loadLockedAssignmentContext(exec, {
  actorUserId,
  organizationPublicId,
  initialContext,
  authorizedResources,
}) {
  const organizationId = initialContext.orgScope?.requestedOrgId;
  const [organizationRows] = await exec.execute(
    'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE',
    [organizationId, organizationPublicId],
  );
  const organization = organizationRows[0] ?? null;
  if (!organization) {
    return {
      ...toOrganizationScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }),
      assignmentTarget: null,
    };
  }

  const targetUserId = authorizedResources?.targetUserId ?? null;
  const userIds = Array.from(new Set([actorUserId, targetUserId].filter((id) => id !== null && id !== undefined)));
  const placeholders = userIds.map(() => '?').join(', ');
  const [userRows] = await exec.execute(
    `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version,
            email_normalized, email_verified_at
     FROM users WHERE id IN (${placeholders}) ORDER BY id ASC FOR SHARE`,
    userIds,
  );
  const userById = new Map(userRows.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;
  const target = targetUserId === null ? null : (userById.get(String(targetUserId)) ?? null);

  const [membershipCandidates] = await exec.execute(
    `SELECT id, user_id, organization_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships
     WHERE organization_id = ? AND user_id IN (${placeholders})
     ORDER BY id ASC`,
    [organization.id, ...userIds],
  );
  const membershipRows = [];
  for (const candidate of membershipCandidates) {
    const isActorMembership = String(candidate.user_id) === String(actorUserId);
    const lockMode = isActorMembership ? 'FOR SHARE' : 'FOR UPDATE';
    const [lockedRows] = await exec.execute(
      `SELECT id, user_id, organization_id, status,
              CAST(permission_version AS CHAR) AS permission_version
       FROM org_memberships WHERE id = ? ${lockMode}`,
      [candidate.id],
    );
    if (lockedRows[0]) membershipRows.push(lockedRows[0]);
  }

  // Lock an absent target membership's unique-key gap after existing rows. A concurrent insert
  // receives a later auto-increment id; the locking read also sees rows committed after the snapshot.
  if (targetUserId !== null && String(targetUserId) !== String(actorUserId)) {
    const targetWasListed = membershipCandidates.some((row) => String(row.user_id) === String(targetUserId));
    if (!targetWasListed) {
      const [currentTargetRows] = await exec.execute(
        `SELECT id, user_id, organization_id, status,
                CAST(permission_version AS CHAR) AS permission_version
         FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR UPDATE`,
        [organization.id, targetUserId],
      );
      if (currentTargetRows[0]) membershipRows.push(currentTargetRows[0]);
    }
  }

  const membershipByUserId = new Map(membershipRows.map((row) => [String(row.user_id), row]));
  const membershipIds = membershipRows.map((row) => row.id);
  let roleRows = [];
  if (membershipIds.length > 0) {
    const membershipPlaceholders = membershipIds.map(() => '?').join(', ');
    [roleRows] = await exec.execute(
      `SELECT id, org_membership_id, role_code, status
       FROM membership_roles WHERE org_membership_id IN (${membershipPlaceholders})
       ORDER BY id ASC FOR UPDATE`,
      membershipIds,
    );
  }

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

async function loadLockedRevocationContext(exec, { actorUserId, organizationPublicId, organizationId, membershipId, targetUserId }) {
  // Exclusive organization lock serializes this revoke with member/role writes that use the
  // organization share lock, closing the last-admin and authorization TOCTOU window.
  const [organizationRows] = await exec.execute(
    'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR UPDATE',
    [organizationId, organizationPublicId],
  );
  const organization = organizationRows[0] ?? null;
  if (!organization) return { ...toOrganizationScope({ organization: null, user: null, membership: null, roles: [], organizationPublicId }), target: null };

  const userIds = [...new Set([String(actorUserId), String(targetUserId)])].sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);
  const [userRows] = await exec.execute(
    `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
     FROM users WHERE id IN (${userIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR SHARE`,
    userIds,
  );
  const userById = new Map(userRows.map((row) => [String(row.id), row]));
  const actor = userById.get(String(actorUserId)) ?? null;
  const target = userById.get(String(targetUserId)) ?? null;
  const [allOrgMembershipRows] = await exec.execute(
    `SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? ORDER BY id ASC FOR UPDATE`,
    [organization.id],
  );
  const membership = allOrgMembershipRows.find((row) => String(row.id) === String(membershipId)) ?? null;
  if (!membership) return { ...toOrganizationScope({ organization, user: actor, membership: null, roles: [], organizationPublicId }), target: null };
  const memberIds = allOrgMembershipRows.map((row) => row.id);
  const [roleRows] = memberIds.length
    ? await exec.execute(
      `SELECT id, org_membership_id, role_code, status FROM membership_roles
       WHERE org_membership_id IN (${memberIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
      memberIds,
    )
    : [[]];
  const actorMembership = allOrgMembershipRows.find((row) => String(row.user_id) === String(actorUserId)) ?? null;
  const actorRoles = actorMembership
    ? roleRows.filter((row) => String(row.org_membership_id) === String(actorMembership.id) && row.status === 'active').map((row) => row.role_code)
    : [];
  return {
    ...toOrganizationScope({ organization, user: actor, membership: actorMembership, roles: actorRoles, organizationPublicId }),
    target: target && membership ? { user: target, membership, roles: roleRows.filter((row) => String(row.org_membership_id) === String(membership.id)), allOrgMembershipRows, allRoleRows: roleRows } : null,
  };
}

/**
 * G5 slice: exact-email, active/verified-user Direct Assignment in one approved Org.
 * The transaction coordinator performs the initial auth check, then L3 locks and a second auth check.
 */
const MEMBER_LIST = Object.freeze({ search: ['displayName', 'email'], sorts: { name: 'displayName', email: 'email' }, defaultSort: 'name', defaultOrder: 'asc', tiebreak: 'membershipId', ownsPaging: false });

// A role that is removed must not leave its duties behind: class assignments, journal consents and
// handled cases would otherwise come back silently if the role were granted again.
export async function releaseRemovedRoleDuties(tx, { organizationId, membershipId, userId, actorUserId, removed, remaining, reason }) {
  for (const role of removed) {
    if (role === 'employer') await revokeAllShares(tx, { membershipId, actorUserId });
    if (role === 'instructor' || role === 'mentor') {
      await tx.execute("UPDATE instructor_assignments SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND role_scope = ? AND status = 'active'", [membershipId, role]);
    }
    if (role === 'learner') {
      await tx.execute("UPDATE cohort_memberships SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'", [membershipId]);
    }
  }
  const lostReviewer = removed.some((role) => role === 'instructor' || role === 'mentor')
    && !remaining.has('instructor') && !remaining.has('mentor');
  if (!lostReviewer) return;
  await tx.execute("UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_scope_id = ? AND grantee_user_id = ? AND status = 'active'", [organizationId, userId]);
  const [cases] = await tx.execute('SELECT id, status FROM support_cases WHERE organization_id = ? AND assigned_handler_user_id = ? ORDER BY id FOR UPDATE', [organizationId, userId]);
  await tx.execute('UPDATE support_cases SET assigned_handler_user_id = NULL, updated_at = UTC_TIMESTAMP(3) WHERE organization_id = ? AND assigned_handler_user_id = ?', [organizationId, userId]);
  for (const supportCase of cases) {
    await tx.execute(
      `INSERT INTO case_status_history
         (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
       VALUES (?, ?, ?, ?, 'org_admin', ?, UTC_TIMESTAMP(3))`,
      [supportCase.id, supportCase.status, supportCase.status, actorUserId, reason],
    );
  }
}

/**
 * Ends one membership and everything that hung on it, inside the caller's transaction.
 * Used when an admin removes a member, a member leaves, and a Platform Admin removes a last-role admin.
 */
export async function releaseMembership(tx, { orgId, targetId, memberId, actorUserId, reason }) {
  const [shares] = await tx.execute(
    'SELECT id FROM membership_scoped_shares WHERE org_membership_id = ? AND share_status = \'active\' ORDER BY id FOR UPDATE',
    [memberId],
  );
  const [consents] = await tx.execute(
    `SELECT id FROM consent_records
     WHERE org_scope_id = ? AND status = 'active' AND (owner_user_id = ? OR grantee_user_id = ?)
     ORDER BY id FOR UPDATE`,
    [orgId, targetId, targetId],
  );
  const [cases] = await tx.execute(
    `SELECT id, status FROM support_cases
     WHERE organization_id = ? AND assigned_handler_user_id = ? ORDER BY id FOR UPDATE`,
    [orgId, targetId],
  );
  const [proposals] = await tx.execute(
    `SELECT id FROM improvement_proposals
     WHERE organization_id = ? AND owner_user_id = ? ORDER BY id FOR UPDATE`,
    [orgId, targetId],
  );
  await tx.execute('SELECT id FROM cohort_memberships WHERE org_membership_id = ? ORDER BY id FOR UPDATE', [memberId]);
  await tx.execute('SELECT id FROM instructor_assignments WHERE org_membership_id = ? ORDER BY id FOR UPDATE', [memberId]);
  await tx.execute(
    `SELECT gm.id FROM group_memberships gm
     INNER JOIN study_groups sg ON sg.id = gm.study_group_id
     WHERE gm.user_id = ? AND sg.organization_id = ? AND sg.visibility = 'org_restricted'
     ORDER BY gm.id FOR UPDATE`,
    [targetId, orgId],
  );

  await tx.execute(
    `UPDATE membership_scoped_shares SET share_status = 'revoked', revoked_at = UTC_TIMESTAMP(3)
     WHERE org_membership_id = ? AND share_status = 'active'`,
    [memberId],
  );
  await tx.execute(
    `UPDATE consent_records SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3)
     WHERE org_scope_id = ? AND status = 'active' AND (owner_user_id = ? OR grantee_user_id = ?)`,
    [orgId, targetId, targetId],
  );
  await tx.execute(
    `UPDATE support_cases SET assigned_handler_user_id = NULL, updated_at = UTC_TIMESTAMP(3)
     WHERE organization_id = ? AND assigned_handler_user_id = ?`,
    [orgId, targetId],
  );
  for (const supportCase of cases) {
    await tx.execute(
      `INSERT INTO case_status_history
         (support_case_id, from_status, to_status, changed_by_user_id, actor_role_label, reason_text, created_at)
       VALUES (?, ?, ?, ?, 'org_admin', ?, UTC_TIMESTAMP(3))`,
      [supportCase.id, supportCase.status, supportCase.status, actorUserId, reason],
    );
  }
  await revokeAllShares(tx, { membershipId: memberId, actorUserId: actorUserId });
  await tx.execute('UPDATE improvement_proposals SET owner_user_id = NULL, updated_at = UTC_TIMESTAMP(3) WHERE organization_id = ? AND owner_user_id = ?', [orgId, targetId]);
  await tx.execute("UPDATE cohort_memberships SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'", [memberId]);
  await tx.execute("UPDATE instructor_assignments SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND status = 'active'", [memberId]);
  await tx.execute(
    `UPDATE group_memberships gm INNER JOIN study_groups sg ON sg.id = gm.study_group_id
     SET gm.status = 'removed', gm.updated_at = UTC_TIMESTAMP(3)
     WHERE gm.user_id = ? AND sg.organization_id = ? AND sg.visibility = 'org_restricted' AND gm.status IN ('pending', 'active')`,
    [targetId, orgId],
  );
  await tx.execute(
    `UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
     WHERE org_membership_id = ? AND status = 'active'`,
    [actorUserId, memberId],
  );
  await tx.execute(
    `UPDATE org_memberships
     SET status = 'revoked', permission_version = permission_version + 1,
         revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), revoke_reason = ?, updated_at = UTC_TIMESTAMP(3)
     WHERE id = ? AND organization_id = ? AND status = 'active'`,
    [actorUserId, reason, memberId, orgId],
  );
  return { shares, consents, cases, proposals };
}

export function createOrgAssignmentService({ dbGateway, coordinator } = {}) {
  if (!dbGateway || typeof dbGateway.withTransaction !== 'function' || typeof dbGateway.withConnection !== 'function') {
    throw new Error('createOrgAssignmentService requires dbGateway');
  }
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createOrgAssignmentService requires the shared authorization coordinator');
  }

  return Object.freeze({
    async authorizeOrgAdminForDirectAssignment({ authContext, organizationPublicId }) {
      if (!authContext?.userId) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      }
      const authorizedContext = await coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadUnLockedActorContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
        }),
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
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: false },
        action: async ({ tx, liveContext }) => {
          const orgId = liveContext?.orgScope?.requestedOrgId;
          if (orgId === null || orgId === undefined) throw notFound();
          const select = `SELECT om.id AS membershipId, u.public_id AS userPublicId, u.display_name AS displayName, u.email_display AS email
             FROM org_memberships om JOIN users u ON u.id = om.user_id
             WHERE om.organization_id = ? AND om.status = 'active'`;
          const found = list ? await runListQuery(tx, select, [orgId], list) : null;
          const [counts] = await tx.execute("SELECT COUNT(*) AS total FROM org_memberships WHERE organization_id = ? AND status = 'active'", [orgId]);
          const members = found ? found.rows : (await tx.execute(`${select}
             ORDER BY u.display_name ASC, om.id ASC LIMIT ? OFFSET ?`, [orgId, limit, offset]))[0];
          const ids = members.map((member) => member.membershipId);
          const [roleRows] = ids.length
            ? await tx.execute(`SELECT org_membership_id, role_code FROM membership_roles WHERE status = 'active' AND org_membership_id IN (${ids.map(() => '?').join(', ')}) ORDER BY org_membership_id ASC, role_code ASC`, ids)
            : [[]];
          const rolesByMembership = new Map();
          for (const row of roleRows) {
            const key = String(row.org_membership_id);
            rolesByMembership.set(key, [...(rolesByMembership.get(key) ?? []), row.role_code]);
          }
          const employerIds = members.map((member) => member.membershipId).filter((id) => rolesByMembership.get(String(id))?.includes('employer'));
          const [shareRows] = employerIds.length
            ? await tx.execute(`SELECT org_membership_id, share_code FROM org_share_grants WHERE status = 'active' AND org_membership_id IN (${employerIds.map(() => '?').join(', ')}) ORDER BY org_membership_id ASC, share_code ASC`, employerIds)
            : [[]];
          const sharesByMembership = new Map();
          for (const row of shareRows) {
            const key = String(row.org_membership_id);
            sharesByMembership.set(key, [...(sharesByMembership.get(key) ?? []), row.share_code]);
          }
          const [totals] = includeRoleCounts
            ? await tx.execute(`SELECT mr.role_code, COUNT(*) AS total FROM membership_roles mr JOIN org_memberships om ON om.id = mr.org_membership_id
               WHERE om.organization_id = ? AND om.status = 'active' AND mr.status = 'active' GROUP BY mr.role_code`, [orgId])
            : [null];
          return {
            items: members.map((member) => ({ membershipId: String(member.membershipId), userPublicId: member.userPublicId, displayName: member.displayName, email: member.email, roles: rolesByMembership.get(String(member.membershipId)) ?? [], ...(employerIds.includes(member.membershipId) ? { shares: sharesByMembership.get(String(member.membershipId)) ?? [] } : {}) })),
            pagination: found?.pagination ?? { limit, offset, total: Number(counts[0]?.total ?? 0) },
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
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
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
          const [rows] = await tx.execute('SELECT user_id FROM org_memberships WHERE id = ? AND organization_id = ? LIMIT 1', [membershipId, organizationId]);
          if (rows.length === 0) throw notFound();
          return { targetUserId: rows[0].user_id, roles };
        },
        lockAuthorizedResources: ({ tx, liveContext, authorizedResources }) => loadLockedAssignmentContext(tx, {
          actorUserId: authContext.userId, organizationPublicId, initialContext: liveContext, authorizedResources,
        }),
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
          if (toAdd.length > 0) await assertNotOwnAppointer(tx, { organizationId: liveContext.orgScope.requestedOrgId, actorUserId: authContext.userId, targetUserId: target.user.id });

          const roleRows = new Map(target.roleRows.map((row) => [row.role_code, row]));
          for (const role of toRemove) {
            const row = roleRows.get(role);
            await tx.execute("UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'", [authContext.userId, row.id]);
          }
          for (const role of toAdd) {
            const old = roleRows.get(role);
            if (old) await tx.execute("UPDATE membership_roles SET status = 'active', assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'revoked'", [authContext.userId, old.id]);
            else await tx.execute("INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at) VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))", [membership.id, role, authContext.userId]);
          }
          await releaseRemovedRoleDuties(tx, {
            organizationId: liveContext.orgScope.requestedOrgId,
            membershipId: membership.id,
            userId: target.user.id,
            actorUserId: authContext.userId,
            removed: toRemove,
            remaining: nextSet,
            reason: dto.reason,
          });
          await tx.execute('UPDATE org_memberships SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = \'active\'', [membership.id]);
          return { statusCode: 200, data: { membershipId: String(membership.id), roles }, auditOverrides: { targetType: 'org_membership', targetRef: String(membership.id), reasonText: dto.reason, metadata: { rolesBefore: [...currentSet, ...(keepsOrgAdmin ? ['org_admin'] : [])], rolesAfter: [...roles, ...(keepsOrgAdmin ? ['org_admin'] : [])], rolesAdded: toAdd, rolesRemoved: toRemove } } };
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
          }),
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

            const [targetRows] = await tx.execute(
              `SELECT id FROM users
               WHERE email_normalized = ? AND status = 'active' AND email_verified_at IS NOT NULL
               LIMIT 1`,
              [dto.email],
            );
            if (targetRows.length === 0) throw notFound();
            return { targetUserId: targetRows[0].id, roles };
          },
          lockAuthorizedResources: ({ tx, liveContext, authorizedResources }) => loadLockedAssignmentContext(tx, {
            actorUserId: authContext.userId,
            organizationPublicId,
            initialContext: liveContext,
            authorizedResources,
          }),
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
            await assertNotOwnAppointer(tx, { organizationId: liveContext.orgScope.requestedOrgId, actorUserId: authContext.userId, targetUserId: target.id });

            let membershipAction;
            if (!membership) {
              const [insertResult] = await tx.execute(
                `INSERT INTO org_memberships
                   (user_id, organization_id, status, permission_version, assigned_by_user_id, created_at, updated_at)
                 VALUES (?, ?, 'active', 1, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
                [target.id, liveContext.orgScope.requestedOrgId, authContext.userId],
              );
              membership = { id: insertResult.insertId, status: 'active' };
              membershipAction = 'created';
            } else if (membership.status === 'revoked') {
              await tx.execute(
                `UPDATE org_memberships
                 SET status = 'active', permission_version = permission_version + 1,
                     assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL,
                     revoke_reason = NULL, updated_at = UTC_TIMESTAMP(3)
                 WHERE id = ? AND organization_id = ? AND user_id = ? AND status = 'revoked'`,
                [authContext.userId, membership.id, liveContext.orgScope.requestedOrgId, target.id],
              );
              membershipAction = 'reactivated';
            } else {
              membershipAction = rolesToActivate.length > 0 ? 'roles_added' : 'unchanged';
            }

            if (rolesToActivate.includes('employer')) await revokeAllShares(tx, { membershipId: membership.id, actorUserId: authContext.userId });
            const existingRolesByCode = new Map(existingRoleRows.map((row) => [row.role_code, row]));
            for (const roleRow of rolesToDeactivate) {
              await tx.execute(
                `UPDATE membership_roles
                 SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3),
                     updated_at = UTC_TIMESTAMP(3)
                 WHERE id = ? AND status = 'active'`,
                [authContext.userId, roleRow.id],
              );
            }
            for (const role of rolesToActivate) {
              const existingRole = existingRolesByCode.get(role);
              if (existingRole) {
                await tx.execute(
                  `UPDATE membership_roles
                   SET status = 'active', assigned_by_user_id = ?, revoked_by_user_id = NULL,
                       revoked_at = NULL, updated_at = UTC_TIMESTAMP(3)
                   WHERE id = ? AND status = 'revoked'`,
                  [authContext.userId, existingRole.id],
                );
              } else {
                await tx.execute(
                  `INSERT INTO membership_roles
                     (org_membership_id, role_code, status, assigned_by_user_id, created_at, updated_at)
                   VALUES (?, ?, 'active', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
                  [membership.id, role, authContext.userId],
                );
              }
              await tx.execute(
                `INSERT INTO user_onboarding_progress
                   (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
                 VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
                 ON DUPLICATE KEY UPDATE updated_at = updated_at`,
                [target.id, `learnloop-core:org:${liveContext.orgScope.requestedOrgId}:${role}`],
              );
            }

            if (membership && membership.status === 'active' && rolesToActivate.length > 0 && membershipWasActive) {
              await tx.execute(
                `UPDATE org_memberships
                 SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3)
                 WHERE id = ? AND organization_id = ? AND user_id = ? AND status = 'active'`,
                [membership.id, liveContext.orgScope.requestedOrgId, target.id],
              );
            }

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
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: true },
        action: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          const [members] = await tx.execute("SELECT id, user_id FROM org_memberships WHERE id = ? AND organization_id = ? AND status = 'active' FOR UPDATE", [membershipId, organizationId]);
          if (!members[0]) throw notFound();
          const [roles] = await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' FOR SHARE", [membershipId]);
          if (!roles.some((row) => row.role_code === 'employer')) {
            throw new AppError({ statusCode: 409, code: 'STATE_CONFLICT', message: 'Sharing applies to members with the employer role' });
          }
          if (share) {
            await assertNotOwnAppointer(tx, { organizationId, actorUserId: authContext.userId, targetUserId: members[0].user_id });
            await tx.execute(
              `INSERT INTO org_share_grants (organization_id, org_membership_id, share_code, status, granted_by_user_id, granted_at)
               VALUES (?, ?, ?, 'active', ?, UTC_TIMESTAMP(3))
               ON DUPLICATE KEY UPDATE status = 'active', granted_by_user_id = VALUES(granted_by_user_id), granted_at = VALUES(granted_at), revoked_by_user_id = NULL, revoked_at = NULL`,
              [organizationId, membershipId, dto.shareCode, authContext.userId],
            );
          } else {
            await tx.execute(
              "UPDATE org_share_grants SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3) WHERE org_membership_id = ? AND share_code = ? AND status = 'active'",
              [authContext.userId, membershipId, dto.shareCode],
            );
          }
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
        loadContext: (tx) => loadUnLockedActorContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
        authzCriteria: {
          expectedTokenVersion: authContext.tokenVersion,
          ...(selfLeave ? {} : { requiredOrgRoles: ['org_admin'] }),
          isMutation: true,
        },
        resolveAuthorizedResources: async ({ tx, liveContext }) => {
          const organizationId = liveContext?.orgScope?.requestedOrgId;
          if (organizationId === null || organizationId === undefined) throw notFound();
          const [rows] = await tx.execute(
            `SELECT id, user_id FROM org_memberships
             WHERE ${selfLeave ? 'user_id' : 'id'} = ? AND organization_id = ? LIMIT 1`,
            [selfLeave ? authContext.userId : membershipId, organizationId],
          );
          if (!rows[0]) throw notFound();
          return { organizationId, membershipId: rows[0].id, targetUserId: rows[0].user_id };
        },
        lockAuthorizedResources: ({ tx, authorizedResources }) => loadLockedRevocationContext(tx, {
          actorUserId: authContext.userId,
          organizationPublicId,
          ...authorizedResources,
        }),
        action: async ({ tx, liveContext }) => {
          const target = liveContext.target;
          if (!target || !target.user || String(target.membership.organization_id) !== String(liveContext.orgScope.requestedOrgId)) throw notFound();
          if (target.membership.status !== 'active') throw membershipAlreadyRevoked();
          const isOrgAdmin = target.roles.some((row) => row.status === 'active' && row.role_code === 'org_admin');
          if (isOrgAdmin) {
            const activeAdminMembershipIds = new Set(liveContext.target.allOrgMembershipRows
              .filter((row) => row.status === 'active')
              .filter((row) => liveContext.target.allRoleRows.some((role) => String(role.org_membership_id) === String(row.id) && role.status === 'active' && role.role_code === 'org_admin'))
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
          const { shares, consents, cases, proposals } = await releaseMembership(tx, { orgId, targetId, memberId, actorUserId: authContext.userId, reason: dto.reason });
          return {
            statusCode: 200,
            data: { organizationId: organizationPublicId, membershipId: String(memberId), membershipStatus: 'revoked', invalidatedShares: shares.length, revokedOrgConsents: consents.length, unassignedCases: cases.length, returnedProposalsToQueue: proposals.length },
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
