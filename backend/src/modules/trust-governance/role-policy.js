import { AppError } from '../../http/error-envelope.js';

/**
 * The one place that says which roles may sit together. Every grant path calls it.
 * Mirrored for the screens in frontend/src/features/roles/role-policy.js; a test keeps the two equal.
 */
export const ORG_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);
export const PRIVILEGED_PLATFORM_ROLES = Object.freeze(['platform_admin', 'platform_moderator']);

/** Inside one organization a membership holds one role, or exactly Instructor and Mentor. */
export function isAllowedOrgRoleSet(roles = []) {
  const set = new Set(roles);
  if (set.size <= 1) return true;
  return set.size === 2 && set.has('instructor') && set.has('mentor');
}

export function assertOrgRoleSet(roles = []) {
  if (isAllowedOrgRoleSet(roles)) return;
  throw new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message: 'In one organization a member holds one role, or Instructor together with Mentor',
    details: [{ field: 'roles', issue: 'INCOMPATIBLE_ROLES' }],
  });
}

export function platformRoleConflict(message) {
  return new AppError({ statusCode: 409, code: 'PLATFORM_ROLE_CONFLICT', message });
}

export function recusalRequired(message) {
  return new AppError({ statusCode: 403, code: 'RECUSAL_REQUIRED', message });
}

/** Accounts that run the platform never administer an organization. */
export async function assertNotPrivilegedPlatform(tx, userId) {
  const [rows] = await tx.execute(
    "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' AND role_code IN ('platform_admin', 'platform_moderator') FOR SHARE",
    [userId],
  );
  if (rows.length > 0) throw platformRoleConflict('This account holds a platform role. End that role first.');
}

/** A platform role never goes to an account that administers an organization or holds the other platform role. */
export async function assertEligibleForPlatformRole(tx, userId, roleCode) {
  const [grants] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' FOR SHARE", [userId]);
  const other = roleCode === 'platform_admin' ? 'platform_moderator' : 'platform_admin';
  if (grants.some((row) => row.role_code === other)) throw platformRoleConflict('One account cannot be both Platform Admin and Platform Moderator');
  const [adminOf] = await tx.execute(
    `SELECT om.id FROM org_memberships om
     JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
     WHERE om.user_id = ? AND om.status = 'active' LIMIT 1 FOR SHARE`,
    [userId],
  );
  if (adminOf.length > 0) throw platformRoleConflict('This account administers an organization. Remove that role first.');
}

/**
 * Platform Admins counted for "last admin": active account, verified email, active grant.
 * Locks the grant rows so two changes cannot both see the other admin as present.
 */
export async function activePlatformAdminIds(tx) {
  const [rows] = await tx.execute(
    `SELECT g.user_id FROM platform_role_grants g
     JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
     WHERE g.role_code = 'platform_admin' AND g.status = 'active'
     ORDER BY g.user_id ASC FOR UPDATE`,
  );
  return rows.map((row) => String(row.user_id));
}

/** A platform admin who belongs to an organization leaves its privileged decisions to someone else. */
export async function isAffiliated(tx, { organizationId, userId }) {
  const [rows] = await tx.execute(
    "SELECT id FROM org_memberships WHERE organization_id = ? AND user_id = ? AND status = 'active' FOR SHARE",
    [organizationId, userId],
  );
  return rows.length > 0;
}

/**
 * Indirect self-grant: an Organization Admin does not hand roles or reports to the person who
 * appointed them. Another Organization Admin has to.
 */
export async function assertNotOwnAppointer(tx, { organizationId, actorUserId, targetUserId }) {
  const [rows] = await tx.execute(
    `SELECT mr.assigned_by_user_id FROM membership_roles mr
     JOIN org_memberships om ON om.id = mr.org_membership_id
     WHERE om.organization_id = ? AND om.user_id = ? AND mr.role_code = 'org_admin' AND mr.status = 'active' FOR SHARE`,
    [organizationId, actorUserId],
  );
  if (rows.some((row) => row.assigned_by_user_id != null && String(row.assigned_by_user_id) === String(targetUserId))) {
    throw recusalRequired('Another Organization Admin has to decide what the person who appointed you receives');
  }
}
