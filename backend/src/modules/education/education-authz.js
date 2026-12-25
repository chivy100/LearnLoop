import { EducationError, fail } from './education-errors.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POSITIVE_INT_STRING = /^[1-9]\d*$/;
const ALL_ORG_ROLES = new Set(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);

export function normalizePositiveId(value, fieldName = 'id', ErrorClass = EducationError) {
  if (typeof value === 'bigint' && value > 0n) return value.toString();
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (POSITIVE_INT_STRING.test(trimmed)) return trimmed;
  }
  fail(
    422,
    'VALIDATION_ERROR',
    `${fieldName} must be a positive integer identifier`,
    [{ field: fieldName, issue: 'INVALID_ID', message: 'Expected positive integer id' }],
    ErrorClass,
  );
}

export function normalizeOptionalPositiveId(value, fieldName = 'id', ErrorClass = EducationError) {
  if (value === undefined || value === null || value === '') return null;
  return normalizePositiveId(value, fieldName, ErrorClass);
}

export function normalizeTokenVersion(value) {
  if (value === null || value === undefined) return null;
  return String(value).trim();
}

export function normalizeTextField(
  value,
  { fieldName, maxLength, required = false, ErrorClass = EducationError } = {},
) {
  if (value === undefined || value === null) {
    if (required) {
      fail(
        422,
        'VALIDATION_ERROR',
        `${fieldName} is required`,
        [{ field: fieldName, issue: 'REQUIRED', message: `${fieldName} is required` }],
        ErrorClass,
      );
    }
    return null;
  }
  if (typeof value !== 'string') {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must be a string`,
      [{ field: fieldName, issue: 'INVALID_TYPE', message: 'Expected string' }],
      ErrorClass,
    );
  }
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must not be empty`,
      [{ field: fieldName, issue: 'EMPTY_STRING', message: `${fieldName} must not be empty` }],
      ErrorClass,
    );
  }
  if (trimmed.length === 0) return null;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(trimmed)) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must not contain control characters`,
      [{ field: fieldName, issue: 'INVALID_CHARACTERS', message: 'Control characters are forbidden' }],
      ErrorClass,
    );
  }
  if (trimmed.length > maxLength) {
    fail(
      422,
      'CHARACTER_LIMIT_EXCEEDED',
      `${fieldName} exceeds maximum length of ${maxLength}`,
      [{ field: fieldName, issue: 'MAX_LENGTH_EXCEEDED', message: `Max length is ${maxLength}` }],
      ErrorClass,
    );
  }
  return trimmed;
}

export function createTransactionRunner({ dbGateway = null, runInTransaction = null } = {}) {
  if (typeof runInTransaction === 'function') return runInTransaction;
  if (dbGateway && typeof dbGateway.withTransaction === 'function') {
    return (fn) => dbGateway.withTransaction(fn);
  }
  throw new Error('Education service requires dbGateway.withTransaction or runInTransaction');
}

function resolveOrgLookup(organizationRef, ErrorClass) {
  if (typeof organizationRef === 'string' && UUID_PATTERN.test(organizationRef.trim())) {
    return {
      sql: 'SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1 FOR SHARE',
      param: organizationRef.trim(),
    };
  }
  if (
    (typeof organizationRef === 'bigint' && organizationRef > 0n)
    || (typeof organizationRef === 'number' && Number.isSafeInteger(organizationRef) && organizationRef > 0)
    || (typeof organizationRef === 'string' && POSITIVE_INT_STRING.test(organizationRef.trim()))
  ) {
    return {
      sql: 'SELECT id, public_id, status FROM organizations WHERE id = ? LIMIT 1 FOR SHARE',
      param: String(organizationRef).trim(),
    };
  }
  fail(404, 'RESOURCE_NOT_FOUND', 'Organization resource not found', undefined, ErrorClass);
}

export async function assertInstructorCohortAssignmentsInTx({
  tx,
  organizationId,
  actorUserId,
  cohortIds,
  AppError = EducationError,
} = {}) {
  const uniqueCohortIds = Array.from(
    new Set((cohortIds ?? []).map((id) => normalizePositiveId(id, 'cohortId', AppError))),
  );
  if (uniqueCohortIds.length === 0) return;

  const placeholders = uniqueCohortIds.map(() => '?').join(', ');
  const [assignRows] = await tx.execute(
    `SELECT cohort_id FROM instructor_assignments
     WHERE organization_id = ? AND user_id = ? AND role_scope = 'instructor' AND status = 'active'
       AND cohort_id IN (${placeholders})
     FOR SHARE`,
    [organizationId, actorUserId, ...uniqueCohortIds],
  );
  const assignedSet = new Set((assignRows ?? []).map((row) => String(row.cohort_id)));
  for (const cohortId of uniqueCohortIds) {
    if (!assignedSet.has(cohortId)) {
      fail(403, 'FORBIDDEN', 'Instructor is not actively assigned to the requested cohort', undefined, AppError);
    }
  }
}

/**
 * L3 / style org-scoped authorization executed inside the active transaction using FOR SHARE locks.
 * Mirrors trust-governance/permission-policy.js error codes and anti-disclosure ordering.
 */
export async function authorizeOrgMemberInTx({
  tx,
  authContext,
  organizationId,
  allowedRoles,
  isMutation = false,
  requiredInstructorCohortIds = null,
  AppError = EducationError,
} = {}) {
  if (!authContext || !authContext.userId) {
    fail(401, 'UNAUTHORIZED', 'Authentication required', undefined, AppError);
  }
  const actorUserId = normalizePositiveId(authContext.userId, 'userId', AppError);
  const orgLookup = resolveOrgLookup(organizationId, AppError);

  const [orgRows] = await tx.execute(orgLookup.sql, [orgLookup.param]);
  const organization = orgRows?.[0] ?? null;

  const [userRows] = await tx.execute(
    'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE',
    [actorUserId],
  );
  const user = userRows?.[0] ?? null;

  if (!user) {
    fail(401, 'UNAUTHORIZED', 'Authentication required', undefined, AppError);
  }
  if (user.status === 'pending_verification') {
    fail(403, 'ACCOUNT_PENDING_VERIFICATION', 'Account email verification is pending', undefined, AppError);
  }
  if (user.status === 'suspended') {
    fail(403, 'ACCOUNT_SUSPENDED', 'Account is suspended', undefined, AppError);
  }
  if (user.status === 'disabled_pseudonymized') {
    fail(401, 'SESSION_REVOKED', 'Account is closed', undefined, AppError);
  }
  if (user.status !== 'active') {
    fail(403, 'FORBIDDEN', 'Account is not active', undefined, AppError);
  }

  if (
    authContext.tokenVersion !== undefined
    && authContext.tokenVersion !== null
    && normalizeTokenVersion(user.token_version) !== normalizeTokenVersion(authContext.tokenVersion)
  ) {
    fail(401, 'TOKEN_VERSION_STALE', 'Session token version is stale', undefined, AppError);
  }

  if (!organization) {
    fail(404, 'RESOURCE_NOT_FOUND', 'Organization resource not found', undefined, AppError);
  }

  const [membershipRows] = await tx.execute(
    `SELECT id, organization_id, user_id, status,
            CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE`,
    [organization.id, actorUserId],
  );
  const membership = membershipRows?.[0] ?? null;

  // Anti-disclosure: mask non-member cross-org probes as 404 before exposing org lifecycle status.
  if (
    !membership
    || String(membership.organization_id) !== String(organization.id)
    || String(membership.user_id) !== String(actorUserId)
  ) {
    fail(404, 'RESOURCE_NOT_FOUND', 'Organization resource not found', undefined, AppError);
  }

  if (membership.status !== 'active') {
    fail(403, 'MEMBERSHIP_REVOKED', 'Active organization membership is required', undefined, AppError);
  }

  if (organization.status === 'draft') {
    fail(403, 'FORBIDDEN', 'Organization is not approved', undefined, AppError);
  }
  if (organization.status === 'suspended') {
    fail(
      403,
      'ORG_SUSPENDED',
      isMutation ? 'Organization is suspended for mutating actions' : 'Organization is suspended',
      undefined,
      AppError,
    );
  }
  if (organization.status !== 'approved') {
    fail(403, 'FORBIDDEN', 'Organization status is not authorized', undefined, AppError);
  }

  if (
    authContext.permissionVersion !== undefined
    && authContext.permissionVersion !== null
    && normalizeTokenVersion(membership.permission_version) !== normalizeTokenVersion(authContext.permissionVersion)
  ) {
    fail(403, 'ROLE_CONTEXT_STALE', 'Organization permission_version is stale; context refresh required', undefined, AppError);
  }

  const [roleRows] = await tx.execute(
    "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE",
    [membership.id],
  );
  const roles = (roleRows ?? [])
    .map((row) => String(row.role_code).toLowerCase())
    .filter((role) => ALL_ORG_ROLES.has(role));

  if (Array.isArray(allowedRoles)) {
    const allowedSet = new Set(allowedRoles);
    if (allowedSet.size === 0 || !roles.some((role) => allowedSet.has(role))) {
      fail(403, 'FORBIDDEN', 'Required organization role missing', undefined, AppError);
    }
  }

  const isOrgAdmin = roles.includes('org_admin');
  const isInstructor = roles.includes('instructor');
  if (
    Array.isArray(requiredInstructorCohortIds)
    && requiredInstructorCohortIds.length > 0
    && !isOrgAdmin
    && isInstructor
  ) {
    await assertInstructorCohortAssignmentsInTx({
      tx,
      organizationId: organization.id,
      actorUserId,
      cohortIds: requiredInstructorCohortIds,
      AppError,
    });
  }

  return Object.freeze({
    actorUserId: String(actorUserId),
    organizationId: String(organization.id),
    organizationPublicId: organization.public_id ?? null,
    membershipId: String(membership.id),
    roles: Object.freeze(roles),
    isOrgAdmin,
    isInstructor,
    isEmployer: roles.includes('employer'),
  });
}

export async function recordEducationAudit({
  auditWriter,
  tx,
  requestId = null,
  actorUserId,
  organizationId,
  actionCode,
  targetType,
  targetRef,
  outcome = 'success',
  reasonText = null,
  metadata = null,
} = {}) {
  if (!auditWriter || typeof auditWriter.record !== 'function') return;
  await auditWriter.record({
    tx,
    requestId,
    actorUserId,
    organizationId,
    actionCode,
    targetType,
    targetRef: String(targetRef),
    outcome,
    reasonText,
    metadata,
  });
}
