import { randomUUID } from 'node:crypto';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { releaseMembership, releaseRemovedRoleDuties } from './org-assignment.service.js';
import { assertNotPrivilegedPlatform, isAffiliated, recusalRequired } from './role-policy.js';
import { rejectAfterAuthorizedAudit } from './authz-tx.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TRANSITIONS = new Set(['draft:approved', 'approved:suspended', 'suspended:approved']);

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

export function createPlatformOrganizationService({ coordinator, verifyStepUp = verifyTransactionalPasswordStepUp } = {}) {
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
    const [users] = await tx.execute(
      `SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version
       FROM users WHERE id = ? LIMIT 1${lock ? ' FOR SHARE' : ''}`,
      [actorUserId],
    );
    const actor = loadUser(users[0]);
    if (!actor) return null;
    const [roles] = await tx.execute(
      `SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active'
       ORDER BY role_code ASC${lock ? ' FOR SHARE' : ''}`,
      [actor.id],
    );
    return { ...actor, platformRoles: roles.map((row) => row.role_code) };
  }

  async function createDraft({ authContext, name, requestId, stepUpPassword }) {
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
        const [insert] = await tx.execute(
          `INSERT INTO organizations (public_id, slug, name, status, created_by_user_id)
           VALUES (?, ?, ?, 'draft', ?)`,
          [publicId, slug, cleanName, liveContext.user.id],
        );
        return {
          statusCode: 201,
          data: { organizationId: publicId, name: cleanName, status: 'draft' },
          auditOverrides: {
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

  async function resolveOrg(tx, organizationPublicId) {
    const [rows] = await tx.execute(
      'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1',
      [organizationPublicId],
    );
    return rows[0] ?? null;
  }

  async function setStatus({ authContext, organizationPublicId, status, reason, requestId, stepUpPassword }) {
    requireStepUp(stepUpPassword);
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!UUID_PATTERN.test(String(organizationPublicId ?? '')) || !['approved', 'suspended'].includes(status)) throw invalidInput();
    if (!cleanReason || cleanReason.length > 500 || /[\u0000-\u001F\u007F]/u.test(cleanReason)) throw invalidInput('A valid reason is required');

    const resource = await coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async ({ tx }) => ({ organization: await resolveOrg(tx, organizationPublicId) }),
      lockAuthorizedResources: async ({ tx, authorizedResources }) => {
        const candidate = authorizedResources?.organization;
        if (!candidate) return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization: null };
        const [orgRows] = await tx.execute(
          'SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR UPDATE',
          [candidate.id, organizationPublicId],
        );
        return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization: orgRows[0] ?? null };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async ({ tx, liveContext }) => {
        await verifyStepUpInsideTransaction(tx, liveContext.user.id, stepUpPassword);
        const organization = liveContext.organization;
        if (!organization) throw resourceNotFound();
        const refused = await assertUnaffiliated(tx, organization.id, liveContext.user.id);
        if (refused) return refused;
        if (!ALLOWED_TRANSITIONS.has(`${organization.status}:${status}`)) {
          throw new AppError({ statusCode: 409, code: 'INVALID_STATE_TRANSITION', message: 'Organization status transition is not allowed' });
        }

        if (status === 'approved') {
          // Approval is serialized by the organization FOR UPDATE lock. Identity/membership/role
          // writes for Org Admin assignment must take this same lock before changing Q1 inputs.
          const [membershipCandidates] = await tx.execute(
            'SELECT id, user_id FROM org_memberships WHERE organization_id = ? AND status = \'active\' ORDER BY id ASC',
            [organization.id],
          );
          const userIds = [...new Set(membershipCandidates.map((row) => String(row.user_id)))].sort(
            (left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0,
          );
          let usersById = new Map();
          if (userIds.length > 0) {
            const [users] = await tx.execute(
              `SELECT id, status, email_verified_at FROM users
               WHERE id IN (${userIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR SHARE`,
              userIds,
            );
            usersById = new Map(users.map((row) => [String(row.id), row]));
          }
          const [lockedMemberships] = membershipCandidates.length > 0
            ? await tx.execute(
              'SELECT id, user_id, status FROM org_memberships WHERE organization_id = ? AND status = \'active\' ORDER BY id ASC FOR UPDATE',
              [organization.id],
            )
            : [[]];
          const membershipIds = lockedMemberships.map((row) => row.id);
          const [roles] = membershipIds.length > 0
            ? await tx.execute(
              `SELECT id, org_membership_id, role_code, status FROM membership_roles
               WHERE org_membership_id IN (${membershipIds.map(() => '?').join(', ')}) ORDER BY id ASC FOR UPDATE`,
              membershipIds,
            )
            : [[]];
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
          await tx.execute(
            `UPDATE organizations SET status = 'approved', verified_by_user_id = ?, verified_at = UTC_TIMESTAMP(3),
             suspended_at = NULL, suspend_reason = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
            [liveContext.user.id, organization.id],
          );
        } else {
          await tx.execute(
            `UPDATE organizations SET status = 'suspended', suspended_at = UTC_TIMESTAMP(3), suspend_reason = ?,
             updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
            [cleanReason, organization.id],
          );
        }
        return {
          statusCode: 200,
          data: { organizationId: organization.public_id, status },
          auditOverrides: {
            organizationId: organization.id,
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

  // D7: a privileged decision about an organization the actor belongs to goes to another Platform Admin.
  async function assertUnaffiliated(tx, organizationId, actorUserId) {
    if (await isAffiliated(tx, { organizationId, userId: actorUserId })) {
      return rejectAfterAuthorizedAudit(recusalRequired('You belong to this organization, so another Platform Admin has to decide'), {
        outcome: 'denied', targetType: 'organization', reasonText: 'Recused: the actor is a member of the organization.', metadata: { recusal: 'affiliation' },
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
        const [orgs] = await tx.execute('SELECT id, public_id FROM organizations WHERE public_id = ? LIMIT 1', [organizationPublicId]);
        const [users] = await tx.execute('SELECT id, public_id FROM users WHERE public_id = ? LIMIT 1', [targetUserPublicId]);
        return { organization: orgs[0] ?? null, targetUser: users[0] ?? null };
      },
      lockAuthorizedResources: async ({ tx, authorizedResources }) => {
        const org = authorizedResources?.organization;
        if (!org) return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization: null, targetUser: null };
        const [orgRows] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? FOR UPDATE', [org.id]);
        const organization = orgRows[0] ?? null;
        if (!organization || !authorizedResources.targetUser) {
          return { user: await loadActor(tx, authContext.userId, { lock: true }), orgScope: null, organization, targetUser: null };
        }
        const ids = [...new Set([String(authContext.userId), String(authorizedResources.targetUser.id)])]
          .sort((a, b) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
        const [users] = await tx.execute(
          `SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version
           FROM users WHERE id IN (${ids.map(() => '?').join(', ')}) ORDER BY id ASC FOR SHARE`,
          ids,
        );
        const actorRow = users.find((row) => String(row.id) === String(authContext.userId));
        const targetUser = users.find((row) => String(row.id) === String(authorizedResources.targetUser.id)) ?? null;
        const actor = loadUser(actorRow);
        const [membershipRows] = targetUser
          ? await tx.execute('SELECT id, status, permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR UPDATE', [organization.id, targetUser.id])
          : [[]];
        const membership = membershipRows[0] ?? null;
        const [roleRows] = membership
          ? await tx.execute('SELECT id, role_code, status FROM membership_roles WHERE org_membership_id = ? ORDER BY id ASC FOR UPDATE', [membership.id])
          : [[]];
        // Acquire platform_role_grants after org_memberships/membership_roles to preserve DAG order.
        const [actorRoles] = actor
          ? await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [actor.id])
          : [[]];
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
        await assertNotPrivilegedPlatform(tx, targetUser.id);
        // D1: the other roles held in this organization are replaced, never added to. Other organizations are not touched.
        const replaced = roleRows.filter((role) => role.status === 'active' && role.role_code !== 'org_admin');
        const holdsThem = membership?.status === 'active' && replaced.length > 0;
        if (holdsThem && !replaceRoles) {
          throw new AppError({ statusCode: 409, code: 'ROLE_REPLACEMENT_REQUIRED', message: 'This person holds other roles here. Confirm that they are replaced.', details: replaced.map((role) => ({ field: 'roles', issue: role.role_code })) });
        }
        if (holdsThem && !cleanReason) throw invalidInput();
        let membershipId = membership?.id;
        let bumpPermissionVersion = false;
        if (!membership) {
          const [insert] = await tx.execute(
            `INSERT INTO org_memberships (user_id, organization_id, status, assigned_by_user_id)
             VALUES (?, ?, 'active', ?)`,
            [targetUser.id, organization.id, liveContext.user.id],
          );
          membershipId = insert.insertId;
        } else if (membership.status !== 'active') {
          await tx.execute(
            `UPDATE org_memberships SET status = 'active', permission_version = permission_version + 1,
             assigned_by_user_id = ?, revoked_by_user_id = NULL, revoked_at = NULL, revoke_reason = NULL,
             updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
            [liveContext.user.id, membership.id],
          );
        } else {
          bumpPermissionVersion = true;
        }
        for (const role of replaced) {
          await tx.execute(
            "UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'",
            [liveContext.user.id, role.id],
          );
        }
        if (replaced.length > 0) {
          await releaseRemovedRoleDuties(tx, {
            organizationId: organization.id, membershipId, userId: targetUser.id, actorUserId: liveContext.user.id,
            removed: replaced.map((role) => role.role_code), remaining: new Set(['org_admin']), reason: cleanReason || 'Appointed Organization Admin',
          });
        }
        const existingAdminRole = roleRows.find((role) => role.role_code === 'org_admin');
        if (existingAdminRole?.status === 'active') {
          throw new AppError({ statusCode: 409, code: 'DUPLICATE_ORG_ADMIN', message: 'User is already an active Organization Admin' });
        }
        if (existingAdminRole) {
          await tx.execute(
            `UPDATE membership_roles SET status = 'active', assigned_by_user_id = ?, revoked_by_user_id = NULL,
             revoked_at = NULL, updated_at = UTC_TIMESTAMP(3) WHERE id = ?`,
            [liveContext.user.id, existingAdminRole.id],
          );
        } else {
          await tx.execute(
            `INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id)
             VALUES (?, 'org_admin', 'active', ?)`,
            [membershipId, liveContext.user.id],
          );
        }
        await tx.execute(
          `INSERT INTO user_onboarding_progress
             (user_id, program_key, latest_completed_version, dismissed_major_version, created_at, updated_at)
           VALUES (?, ?, NULL, NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
           ON DUPLICATE KEY UPDATE updated_at = updated_at`,
          [targetUser.id, `learnloop-core:org:${organization.id}:org_admin`],
        );
        if (bumpPermissionVersion) {
          await tx.execute(
            'UPDATE org_memberships SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?',
            [membershipId],
          );
        }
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
  async function revokeOrgAdmin({ authContext, organizationPublicId, targetUserPublicId, reason, requestId, stepUpPassword }) {
    requireStepUp(stepUpPassword);
    if (!UUID_PATTERN.test(String(organizationPublicId ?? '')) || !UUID_PATTERN.test(String(targetUserPublicId ?? ''))) throw invalidInput();
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason || cleanReason.length > 500) throw invalidInput();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => ({ user: await loadActor(tx, authContext.userId), orgScope: null }),
      resolveAuthorizedResources: async () => ({}),
      lockAuthorizedResources: async ({ tx }) => {
        const [orgs] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE public_id = ? FOR UPDATE', [organizationPublicId]);
        const organization = orgs[0] ?? null;
        const actor = await loadActor(tx, authContext.userId, { lock: true });
        if (!organization) return { user: actor, orgScope: null, organization: null, admins: [], target: null };
        const [admins] = await tx.execute(
          `SELECT om.id AS membership_id, u.id AS user_id, u.public_id, u.status AS user_status, u.email_verified_at, mr.id AS role_id
           FROM org_memberships om
           JOIN users u ON u.id = om.user_id
           JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
           WHERE om.organization_id = ? AND om.status = 'active'
           ORDER BY om.id ASC FOR UPDATE`,
          [organization.id],
        );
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
          throw new AppError({ statusCode: 409, code: 'LAST_ORG_ADMIN_PROTECTED', message: 'Appoint another active Organization Admin first' });
        }
        await tx.execute(
          "UPDATE membership_roles SET status = 'revoked', revoked_by_user_id = ?, revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'active'",
          [liveContext.user.id, target.role_id],
        );
        const [others] = await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' FOR SHARE", [target.membership_id]);
        if (!others.some((row) => row.role_code === 'instructor' || row.role_code === 'mentor')) {
          await tx.execute('UPDATE support_cases SET assigned_handler_user_id = NULL, updated_at = UTC_TIMESTAMP(3) WHERE organization_id = ? AND assigned_handler_user_id = ?', [organization.id, target.user_id]);
        }
        if (others.length === 0) {
          // No role left: the membership ends with the same clean-up as removing any member.
          await releaseMembership(tx, { orgId: organization.id, targetId: target.user_id, memberId: target.membership_id, actorUserId: liveContext.user.id, reason: cleanReason });
        } else {
          await tx.execute('UPDATE org_memberships SET permission_version = permission_version + 1, updated_at = UTC_TIMESTAMP(3) WHERE id = ?', [target.membership_id]);
        }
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
