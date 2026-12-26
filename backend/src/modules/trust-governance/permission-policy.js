import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';

const ORG_ASSIGNABLE_ROLES_BY_ORG_ADMIN = new Set(['learner', 'instructor', 'mentor', 'employer']);

const ALL_ORG_ROLES = new Set(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);

/** Roles that make someone part of an organisation. An employer is an outside partner. */
export const ORG_INTERNAL_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'org_admin']);

export function hasInternalOrgRole(roles = []) {
  return roles.some((role) => ORG_INTERNAL_ROLES.includes(role));
}

const PLATFORM_ROLES = new Set(['learner', 'platform_moderator', 'platform_admin']);

/**
 * Pure server-side RBAC/ABAC/ownership/scope policy evaluator.
 * Never trusts client-supplied role/activeOrgId; requires live DB snapshots in real execution.
 * denies normal-member reads and writes when an organization is suspended.
 */
export function evaluateAuthorization({
  user,
  expectedTokenVersion,
  orgScope = null,
  isMutation = true,
  requiredOrgRoles = null,
  requiredPlatformRoles = null,
  ownerUserId = null,
  disallowSelfAction = false,
} = {}) {
  if (!user || !user.id) {
    throw new AppError({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
  }

  if (user.status === 'pending_verification') {
    throw new AppError({
      statusCode: 403,
      code: 'ACCOUNT_PENDING_VERIFICATION',
      message: 'Account email verification is pending',
    });
  }
  if (user.status === 'suspended') {
    throw new AppError({
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      message: 'Account is suspended',
    });
  }
  if (user.status === 'disabled_pseudonymized') {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_REVOKED',
      message: 'Account is closed',
    });
  }
  if (user.status !== 'active') {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Account is not active',
    });
  }

  if (
    expectedTokenVersion !== undefined &&
    normalizeTokenVersionDecimal(user.tokenVersion) !== normalizeTokenVersionDecimal(expectedTokenVersion)
  ) {
    throw new AppError({
      statusCode: 401,
      code: 'TOKEN_VERSION_STALE',
      message: 'Session token version is stale',
    });
  }

  if (disallowSelfAction && ownerUserId !== null && ownerUserId === user.id) {
    throw new AppError({
      statusCode: 403,
      code: 'SELF_VERIFY_FORBIDDEN',
      message: 'Owner cannot verify their own resource',
    });
  }

  if (ownerUserId !== null && !disallowSelfAction && ownerUserId !== user.id) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Resource ownership check failed',
    });
  }

  if (Array.isArray(requiredPlatformRoles)) {
    if (requiredPlatformRoles.length === 0) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Required platform role allowlist is empty',
      });
    }
    const activePlatformRoles = new Set(user.platformRoles ?? []);
    const ok = requiredPlatformRoles.some((role) => PLATFORM_ROLES.has(role) && activePlatformRoles.has(role));
    if (!ok) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Required platform role missing',
      });
    }
  }

  if (orgScope) {
    const { requestedOrgId, organization, membership, expectedPermissionVersion } = orgScope;
    // Anti-disclosure: mask missing Org AND non-member probes identically as 404
    // BEFORE revealing organization lifecycle status (draft vs suspended vs approved).
    if (
      !organization ||
      organization.id !== requestedOrgId ||
      !membership ||
      membership.organizationId !== requestedOrgId ||
      membership.userId !== user.id
    ) {
      throw new AppError({
        statusCode: 404,
        code: 'RESOURCE_NOT_FOUND',
        message: 'Organization resource not found',
      });
    }

    if (membership.status !== 'active') {
      throw new AppError({
        statusCode: 403,
        code: 'MEMBERSHIP_REVOKED',
        message: 'Active organization membership is required',
      });
    }

    if (organization.status === 'draft') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Organization is not approved',
      });
    }

    if (organization.status === 'suspended') {
      throw new AppError({
        statusCode: 403,
        code: 'ORG_SUSPENDED',
        message: isMutation
          ? 'Organization is suspended for mutating actions'
          : 'Organization is suspended',
      });
    } else if (organization.status !== 'approved') {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Organization status is not authorized',
      });
    }

    if (expectedPermissionVersion !== undefined && membership.permissionVersion !== expectedPermissionVersion) {
      throw new AppError({
        statusCode: 403,
        code: 'ROLE_CONTEXT_STALE',
        message: 'Organization permission_version is stale; context refresh required',
      });
    }

    if (Array.isArray(requiredOrgRoles)) {
      if (requiredOrgRoles.length === 0) {
        throw new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Required organization role allowlist is empty',
        });
      }
      const grantedOrgRoles = new Set(
        (membership.roles ?? []).filter((r) => ALL_ORG_ROLES.has(r)),
      );
      const hasOrgRole = requiredOrgRoles.some((r) => grantedOrgRoles.has(r));
      if (!hasOrgRole) {
        throw new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Required organization role missing',
        });
      }
    }
  }

  return Object.freeze({ allowed: true });
}

/**
 * Enforce Direct Assignment role boundary for Org Admin vs Platform Admin.
 */
export function assertOrgAdminAssignableRoles(requestedRoles) {
  if (!Array.isArray(requestedRoles) || requestedRoles.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'At least one assignable organization role is required',
    });
  }
  for (const role of requestedRoles) {
    if (!ORG_ASSIGNABLE_ROLES_BY_ORG_ADMIN.has(role)) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: `Role "${String(role)}" cannot be granted via Organization Admin Direct Assignment`,
      });
    }
  }
  return Object.freeze(Array.from(new Set(requestedRoles)));
}
