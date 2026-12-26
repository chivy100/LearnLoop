import { AppError } from '../../shared/errors/app-error.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';

const defaultRepository = createTrustGovernanceRepository();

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
export async function assertNotPrivilegedPlatform(tx, userId, repository = defaultRepository) {
  const rows = await repository.findActivePrivilegedPlatformRolesForShare(tx, userId);
  if (rows.length > 0) throw platformRoleConflict('This account holds a platform role. End that role first.');
}

/** A platform role never goes to an account that administers an organization or holds the other platform role. */
export async function assertEligibleForPlatformRole(tx, userId, roleCode, repository = defaultRepository) {
  const grants = await repository.findActivePlatformRoles(tx, userId, { orderBy: null, lock: 'FOR SHARE' });
  const other = roleCode === 'platform_admin' ? 'platform_moderator' : 'platform_admin';
  if (grants.some((row) => row.role_code === other)) throw platformRoleConflict('One account cannot be both Platform Admin and Platform Moderator');
  const adminOf = await repository.findActiveOrgAdminMembershipIdForShare(tx, userId);
  if (adminOf.length > 0) throw platformRoleConflict('This account administers an organization. Remove that role first.');
}

/**
 * Platform Admins counted for "last admin": active account, verified email, active grant.
 * Locks the grant rows so two changes cannot both see the other admin as present.
 */
export async function activePlatformAdminIds(tx, repository = defaultRepository) {
  const rows = await repository.findActivePlatformAdminIdsForUpdate(tx);
  return rows.map((row) => String(row.user_id));
}

/** A platform admin who belongs to an organization leaves its privileged decisions to someone else. */
export async function isAffiliated(tx, { organizationId, userId }, repository = defaultRepository) {
  const rows = await repository.findActiveOrgMembershipIdForShare(tx, { organizationId, userId });
  return rows.length > 0;
}

/**
 * Indirect self-grant: an Organization Admin does not hand roles or reports to the person who
 * appointed them. Another Organization Admin has to.
 */
export async function assertNotOwnAppointer(tx, { organizationId, actorUserId, targetUserId }, repository = defaultRepository) {
  const rows = await repository.findOrgAdminAssignedBy(tx, { organizationId, actorUserId });
  if (rows.some((row) => row.assigned_by_user_id != null && String(row.assigned_by_user_id) === String(targetUserId))) {
    throw recusalRequired('Another Organization Admin has to decide what the person who appointed you receives');
  }
}
