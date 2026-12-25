import { parseListQuery, runListQuery, withPagination } from '../../shared/list-query.js';
import { EducationError, fail } from './education-errors.js';
import {
  authorizeOrgMemberInTx,
  createTransactionRunner,
  normalizeOptionalPositiveId,
  normalizePositiveId,
  normalizeTextField,
  recordEducationAudit,
} from './education-authz.js';

const ORG_ADMIN_ONLY_ROLES = Object.freeze(['org_admin']);
const ASCII_TOKEN_PATTERN = /^[\x21-\x7E]+$/;
const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const UNIT_STATUS_SET = new Set(['active', 'archived']);
const PROGRAM_STATUS_SET = new Set(['active', 'archived']);
const COHORT_STATUS_SET = new Set(['planned', 'active', 'completed', 'archived']);
const COHORT_CREATE_STATUS_SET = new Set(['planned', 'active']);
const COHORT_UPDATE_STATUS_SET = new Set(['planned', 'active', 'completed']);
const COHORT_MEMBER_STATUS_SET = new Set(['active', 'completed', 'revoked']);
const INSTRUCTOR_STATUS_SET = new Set(['active', 'revoked']);
const INSTRUCTOR_ROLE_SCOPE_SET = new Set(['instructor', 'mentor']);

const UNIT_CREATE_KEYS = new Set(['code', 'name']);
const UNIT_UPDATE_KEYS = new Set(['code', 'name']);
const PROGRAM_CREATE_KEYS = new Set(['educationUnitId', 'code', 'name']);
const PROGRAM_UPDATE_KEYS = new Set(['educationUnitId', 'code', 'name']);
const COHORT_CREATE_KEYS = new Set([
  'programId',
  'code',
  'name',
  'termLabel',
  'startDate',
  'endDate',
  'similarityPoolKey',
  'status',
]);
const COHORT_UPDATE_KEYS = new Set([
  'programId',
  'code',
  'name',
  'termLabel',
  'startDate',
  'endDate',
  'similarityPoolKey',
  'status',
]);
// A person is named by user id or by their membership in this organization, which is what the member list exposes.
const COHORT_MEMBER_ADD_KEYS = new Set(['userId', 'orgMembershipId']);
const INSTRUCTOR_ADD_KEYS = new Set(['userId', 'orgMembershipId', 'roleScope']);

function assertPlainObject(payload, context, ErrorClass) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    fail(422, 'VALIDATION_ERROR', `${context} must be a JSON object`, undefined, ErrorClass);
  }
}

function assertAllowedKeys(payload, allowedKeys, context, ErrorClass) {
  assertPlainObject(payload, context, ErrorClass);
  const unknownKeys = Object.keys(payload).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    fail(
      422,
      'VALIDATION_ERROR',
      `Unknown fields are not permitted in ${context}`,
      unknownKeys.map((field) => ({
        field,
        issue: 'UNKNOWN_FIELD',
        message: `Field "${field}" is not allowed`,
      })),
      ErrorClass,
    );
  }
}

function assertNonEmptyPatch(payload, context, ErrorClass) {
  if (Object.keys(payload).length === 0) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${context} must include at least one updatable field`,
      [{ field: 'payload', issue: 'EMPTY_PATCH', message: 'Provide at least one field to update' }],
      ErrorClass,
    );
  }
}

function normalizeAsciiCode(value, { fieldName, maxLength = 80, required = false, ErrorClass }) {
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
  if (trimmed.length === 0) {
    if (required) {
      fail(
        422,
        'VALIDATION_ERROR',
        `${fieldName} must not be empty`,
        [{ field: fieldName, issue: 'EMPTY_STRING', message: `${fieldName} must not be empty` }],
        ErrorClass,
      );
    }
    return null;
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
  if (!ASCII_TOKEN_PATTERN.test(trimmed)) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must contain only printable ASCII characters without spaces`,
      [{ field: fieldName, issue: 'INVALID_CHARACTERS', message: 'Expected ASCII token without whitespace' }],
      ErrorClass,
    );
  }
  return trimmed;
}

function normalizeCalendarDate(value, fieldName, ErrorClass) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must be an ISO calendar date string (YYYY-MM-DD)`,
      [{ field: fieldName, issue: 'INVALID_TYPE', message: 'Expected YYYY-MM-DD string' }],
      ErrorClass,
    );
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!CALENDAR_DATE_PATTERN.test(trimmed)) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must use YYYY-MM-DD format`,
      [{ field: fieldName, issue: 'INVALID_DATE_FORMAT', message: 'Expected YYYY-MM-DD' }],
      ErrorClass,
    );
  }
  const [year, month, day] = trimmed.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year
    || utc.getUTCMonth() + 1 !== month
    || utc.getUTCDate() !== day
  ) {
    fail(
      422,
      'VALIDATION_ERROR',
      `${fieldName} must be a valid calendar date`,
      [{ field: fieldName, issue: 'INVALID_DATE', message: 'Calendar date does not exist' }],
      ErrorClass,
    );
  }
  return trimmed;
}

function normalizeDbDateValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function assertValidDateRange(startDate, endDate, ErrorClass) {
  if (startDate !== null && endDate !== null && endDate < startDate) {
    fail(
      422,
      'VALIDATION_ERROR',
      'endDate must be on or after startDate',
      [{ field: 'endDate', issue: 'INVALID_DATE_RANGE', message: 'endDate must be >= startDate' }],
      ErrorClass,
    );
  }
}

function assertEnumValue(value, allowedSet, fieldName, ErrorClass) {
  if (typeof value !== 'string' || !allowedSet.has(value)) {
    fail(
      422,
      'VALIDATION_ERROR',
      `Invalid ${fieldName}`,
      [{ field: fieldName, issue: 'INVALID_ENUM', message: `Allowed: ${Array.from(allowedSet).join(', ')}` }],
      ErrorClass,
    );
  }
  return value;
}

function isDuplicateEntryError(err) {
  return err?.errno === 1062 || err?.code === 'ER_DUP_ENTRY';
}

function throwDuplicateResource(message, ErrorClass) {
  fail(409, 'DUPLICATE_RESOURCE', message, undefined, ErrorClass);
}

function toUnitDto(row) {
  return Object.freeze({
    id: String(row.id),
    organizationId: String(row.organization_id),
    code: row.code,
    name: row.name,
    status: row.status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

function toProgramDto(row) {
  return Object.freeze({
    id: String(row.id),
    organizationId: String(row.organization_id),
    educationUnitId: row.education_unit_id === null || row.education_unit_id === undefined
      ? null
      : String(row.education_unit_id),
    code: row.code,
    name: row.name,
    status: row.status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

function toCohortDto(row) {
  return Object.freeze({
    id: String(row.id),
    organizationId: String(row.organization_id),
    programId: row.program_id === null || row.program_id === undefined ? null : String(row.program_id),
    code: row.code,
    name: row.name,
    termLabel: row.term_label,
    startDate: normalizeDbDateValue(row.start_date),
    endDate: normalizeDbDateValue(row.end_date),
    similarityPoolKey: row.similarity_pool_key ?? null,
    status: row.status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

function toCohortMemberDto(row) {
  return Object.freeze({
    id: String(row.id),
    cohortId: String(row.cohort_id),
    orgMembershipId: String(row.org_membership_id),
    userId: String(row.user_id),
    displayName: row.display_name ?? null,
    status: row.status,
    enrolledAt: row.enrolled_at ?? null,
    revokedAt: row.revoked_at ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

function toInstructorAssignmentDto(row) {
  return Object.freeze({
    id: String(row.id),
    cohortId: String(row.cohort_id),
    orgMembershipId: String(row.org_membership_id),
    userId: String(row.user_id),
    organizationId: String(row.organization_id),
    roleScope: row.role_scope,
    displayName: row.display_name ?? null,
    status: row.status,
    assignedAt: row.assigned_at ?? null,
    revokedAt: row.revoked_at ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  });
}

function readTargetPerson(payload, AppError) {
  if (payload.userId !== undefined && payload.orgMembershipId !== undefined) {
    fail(422, 'VALIDATION_ERROR', 'Send userId or orgMembershipId, not both', [{ field: 'orgMembershipId', issue: 'CONFLICTING_FIELDS', message: 'Choose one' }], AppError);
  }
  return payload.orgMembershipId === undefined
    ? { userId: normalizePositiveId(payload.userId, 'userId', AppError) }
    : { orgMembershipId: normalizePositiveId(payload.orgMembershipId, 'orgMembershipId', AppError) };
}

/** Only a membership of this organization resolves, so nobody outside it can be looked up. */
async function resolveTargetUserId(tx, organizationId, target, AppError) {
  if (target.userId !== undefined) return target.userId;
  const [rows] = await tx.execute(
    'SELECT user_id FROM org_memberships WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
    [target.orgMembershipId, organizationId],
  );
  if (!rows?.[0]) {
    fail(422, 'VALIDATION_ERROR', 'Target user must hold an active membership in this organization', [{ field: 'orgMembershipId', issue: 'TARGET_NOT_ACTIVE_ORG_MEMBER', message: 'Active org membership required' }], AppError);
  }
  return String(rows[0].user_id);
}

async function assertFailClosedAudit({
  auditWriter,
  tx,
  requestId,
  actorUserId,
  organizationId,
  actionCode,
  targetType,
  targetRef,
  metadata = null,
  AppError,
}) {
  if (!auditWriter || typeof auditWriter.record !== 'function') {
    fail(500, 'INTERNAL_ERROR', 'AuditWriter is required for hierarchy mutations (fail-closed)', undefined, AppError);
  }
  // Always pass generic reasonText: null and non-sensitive structural metadata only.
  await recordEducationAudit({
    auditWriter,
    tx,
    requestId,
    actorUserId,
    organizationId,
    actionCode,
    targetType,
    targetRef,
    outcome: 'success',
    reasonText: null,
    metadata,
  });
}

async function assertActiveUnitInOrg({ tx, organizationId, educationUnitId, AppError }) {
  if (educationUnitId === null) return null;
  const [rows] = await tx.execute(
    'SELECT id, organization_id, status FROM education_units WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
    [educationUnitId, organizationId],
  );
  const unit = rows?.[0] ?? null;
  if (!unit) {
    fail(404, 'RESOURCE_NOT_FOUND', 'Education unit not found in organization', undefined, AppError);
  }
  if (unit.status !== 'active') {
    fail(
      422,
      'VALIDATION_ERROR',
      'Programs can only reference an active education unit',
      [{ field: 'educationUnitId', issue: 'INACTIVE_PARENT', message: 'Education unit is not active' }],
      AppError,
    );
  }
  return unit;
}

async function assertActiveProgramInOrg({ tx, organizationId, programId, AppError }) {
  if (programId === null) return null;
  const [rows] = await tx.execute(
    'SELECT id, organization_id, status FROM programs WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
    [programId, organizationId],
  );
  const program = rows?.[0] ?? null;
  if (!program) {
    fail(404, 'RESOURCE_NOT_FOUND', 'Program not found in organization', undefined, AppError);
  }
  if (program.status !== 'active') {
    fail(
      422,
      'VALIDATION_ERROR',
      'Cohorts can only reference an active program',
      [{ field: 'programId', issue: 'INACTIVE_PARENT', message: 'Program is not active' }],
      AppError,
    );
  }
  return program;
}

async function assertEligibleTargetUserAndRole({
  tx,
  organizationId,
  targetUserId,
  requiredRoleCode,
  AppError,
}) {
  // Check org membership FIRST so non-org callers cannot enumerate global user existence/status.
  const [membershipRows] = await tx.execute(
    'SELECT id, organization_id, user_id, status FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1 FOR SHARE',
    [organizationId, targetUserId],
  );
  const membership = membershipRows?.[0] ?? null;
  if (!membership || membership.status !== 'active') {
    fail(
      422,
      'VALIDATION_ERROR',
      'Target user must hold an active membership in this organization',
      [{ field: 'userId', issue: 'TARGET_NOT_ACTIVE_ORG_MEMBER', message: 'Active org membership required' }],
      AppError,
    );
  }

  const [userRows] = await tx.execute(
    'SELECT id, status, email_verified_at FROM users WHERE id = ? LIMIT 1 FOR SHARE',
    [targetUserId],
  );
  const targetUser = userRows?.[0] ?? null;
  if (!targetUser) {
    fail(404, 'RESOURCE_NOT_FOUND', 'Target user not found', undefined, AppError);
  }
  if (targetUser.status !== 'active') {
    fail(
      422,
      'VALIDATION_ERROR',
      'Target user account must be active',
      [{ field: 'userId', issue: 'USER_NOT_ACTIVE', message: 'User account is not active' }],
      AppError,
    );
  }
  if (targetUser.email_verified_at === null || targetUser.email_verified_at === undefined) {
    fail(
      422,
      'VALIDATION_ERROR',
      'Target user email must be verified',
      [{ field: 'userId', issue: 'EMAIL_NOT_VERIFIED', message: 'User email is not verified' }],
      AppError,
    );
  }

  const [roleRows] = await tx.execute(
    "SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND role_code = ? AND status = 'active' LIMIT 1 FOR SHARE",
    [membership.id, requiredRoleCode],
  );
  if (!roleRows?.[0]) {
    fail(
      403,
      'FORBIDDEN',
      `Target user does not hold an active "${requiredRoleCode}" role in this organization`,
      [{ field: 'userId', issue: 'MISSING_ELIGIBLE_ROLE', message: `Active ${requiredRoleCode} role required` }],
      AppError,
    );
  }

  return {
    orgMembershipId: String(membership.id),
    userId: String(targetUser.id),
  };
}

/**
 * Academic Hierarchy CRUD Service.
 * Uses only the 5 existing Batch 005 tables:
 * education_units, programs, cohorts, cohort_memberships, instructor_assignments
 * (plus read-only FOR SHARE eligibility checks on users, org_memberships, membership_roles).
 *
 * Enforces:
 * - org_admin-only access via L3 FOR SHARE authorizeOrgMemberInTx
 * - fail-closed auditWriter.record (generic reasonText: null, zero sensitive free-text)
 * - retrySafe: false on mutations
 * - soft archive / soft revoke only (zero hard deletes)
 * - re-adding a previously revoked cohort membership returns 409 DUPLICATE_RESOURCE
 *   (no reactivation via Add in V1; revoked membership history is preserved)
 */
const UNIT_LIST = Object.freeze({ search: ['code', 'name'], sorts: { name: 'name', code: 'code', createdAt: 'created_at' }, defaultSort: 'createdAt', tiebreak: 'id' });
const PROGRAM_LIST = Object.freeze({ search: ['code', 'name'], sorts: { name: 'name', code: 'code', createdAt: 'created_at' }, defaultSort: 'createdAt', tiebreak: 'id' });
const COHORT_LIST = Object.freeze({ search: ['code', 'name', 'term_label'], sorts: { name: 'name', code: 'code', createdAt: 'created_at' }, defaultSort: 'createdAt', tiebreak: 'id' });
const MEMBER_LIST = Object.freeze({ sorts: { createdAt: 'created_at', status: 'status' }, defaultSort: 'createdAt', tiebreak: 'id' });
const INSTRUCTOR_LIST = Object.freeze({ sorts: { createdAt: 'created_at', status: 'status' }, defaultSort: 'createdAt', tiebreak: 'id' });

export function createEducationHierarchyService({
  dbGateway = null,
  runInTransaction = null,
  auditWriter = null,
  AppError = EducationError,
} = {}) {
  const withTx = createTransactionRunner({ dbGateway, runInTransaction });
  const withMutationTx = (fn) => withTx(fn, { retrySafe: false });

  return Object.freeze({
    // --- Education Units ---
    async listUnits({ authContext, organizationId, query = {} }) {
      const statusFilter = query.status !== undefined && query.status !== ''
        ? assertEnumValue(query.status, UNIT_STATUS_SET, 'status', AppError)
        : null;

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: false,
          AppError,
        });

        const conditions = ['organization_id = ?'];
        const params = [auth.organizationId];
        if (statusFilter) {
          conditions.push('status = ?');
          params.push(statusFilter);
        }

        const sql = `SELECT id, organization_id, code, name, status, created_at, updated_at
           FROM education_units
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, UNIT_LIST);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY id ASC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toUnitDto), listed?.pagination));
      });
    },

    async createUnit({ authContext, organizationId, payload = {}, requestId = null }) {
      assertAllowedKeys(payload, UNIT_CREATE_KEYS, 'education unit payload', AppError);
      const code = normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError });
      const name = normalizeTextField(payload.name, {
        fieldName: 'name',
        maxLength: 160,
        required: true,
        ErrorClass: AppError,
      });

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [existing] = await tx.execute(
          'SELECT id FROM education_units WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
          [auth.organizationId, code],
        );
        if (existing?.[0]) {
          throwDuplicateResource('Education unit code already exists in this organization', AppError);
        }

        let insertResult;
        try {
          [insertResult] = await tx.execute(
            `INSERT INTO education_units (organization_id, code, name, status, created_at, updated_at)
             VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [auth.organizationId, code, name],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Education unit code already exists in this organization', AppError);
          }
          throw err;
        }

        const unitId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!unitId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created education unit identifier', undefined, AppError);
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_UNIT_CREATED',
          targetType: 'education_unit',
          targetRef: unitId,
          metadata: { newStatus: 'active' },
          AppError,
        });

        return Object.freeze({
          id: unitId,
          organizationId: auth.organizationId,
          code,
          name,
          status: 'active',
        });
      });
    },

    async updateUnit({ authContext, organizationId, unitId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(unitId, 'unitId', AppError);
      assertAllowedKeys(payload, UNIT_UPDATE_KEYS, 'education unit update payload', AppError);
      assertNonEmptyPatch(payload, 'education unit update payload', AppError);

      const nextCodeInput = payload.code !== undefined
        ? normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError })
        : undefined;
      const nextNameInput = payload.name !== undefined
        ? normalizeTextField(payload.name, { fieldName: 'name', maxLength: 160, required: true, ErrorClass: AppError })
        : undefined;

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, code, name, status, created_at, updated_at
           FROM education_units
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Education unit not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Archived education unit cannot be modified', undefined, AppError);
        }

        const code = nextCodeInput !== undefined ? nextCodeInput : current.code;
        const name = nextNameInput !== undefined ? nextNameInput : current.name;

        if (code !== current.code) {
          const [dupRows] = await tx.execute(
            'SELECT id FROM education_units WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
            [auth.organizationId, code, id],
          );
          if (dupRows?.[0]) {
            throwDuplicateResource('Education unit code already exists in this organization', AppError);
          }
        }

        try {
          await tx.execute(
            `UPDATE education_units
             SET code = ?, name = ?, updated_at = UTC_TIMESTAMP(3)
             WHERE id = ? AND organization_id = ?`,
            [code, name, id, auth.organizationId],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Education unit code already exists in this organization', AppError);
          }
          throw err;
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_UNIT_UPDATED',
          targetType: 'education_unit',
          targetRef: id,
          metadata: { updatedFields: Object.keys(payload).sort() },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          code,
          name,
          status: current.status,
        });
      });
    },

    async archiveUnit({ authContext, organizationId, unitId, requestId = null }) {
      const id = normalizePositiveId(unitId, 'unitId', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, code, name, status, created_at, updated_at
           FROM education_units
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Education unit not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Education unit is already archived', undefined, AppError);
        }

        await tx.execute(
          `UPDATE education_units
           SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND organization_id = ?`,
          [id, auth.organizationId],
        );

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_UNIT_ARCHIVED',
          targetType: 'education_unit',
          targetRef: id,
          metadata: { previousStatus: current.status, newStatus: 'archived' },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          code: current.code,
          name: current.name,
          status: 'archived',
        });
      });
    },

    // --- Programs ---
    async listPrograms({ authContext, organizationId, query = {} }) {
      const statusFilter = query.status !== undefined && query.status !== ''
        ? assertEnumValue(query.status, PROGRAM_STATUS_SET, 'status', AppError)
        : null;
      const unitFilter = normalizeOptionalPositiveId(query.educationUnitId, 'educationUnitId', AppError);

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: false,
          AppError,
        });

        const conditions = ['organization_id = ?'];
        const params = [auth.organizationId];
        if (statusFilter) {
          conditions.push('status = ?');
          params.push(statusFilter);
        }
        if (unitFilter) {
          conditions.push('education_unit_id = ?');
          params.push(unitFilter);
        }

        const sql = `SELECT id, organization_id, education_unit_id, code, name, status, created_at, updated_at
           FROM programs
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, PROGRAM_LIST);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY id ASC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toProgramDto), listed?.pagination));
      });
    },

    async createProgram({ authContext, organizationId, payload = {}, requestId = null }) {
      assertAllowedKeys(payload, PROGRAM_CREATE_KEYS, 'program payload', AppError);
      const educationUnitId = normalizeOptionalPositiveId(payload.educationUnitId, 'educationUnitId', AppError);
      const code = normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError });
      const name = normalizeTextField(payload.name, {
        fieldName: 'name',
        maxLength: 160,
        required: true,
        ErrorClass: AppError,
      });

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        await assertActiveUnitInOrg({ tx, organizationId: auth.organizationId, educationUnitId, AppError });

        const [existing] = await tx.execute(
          'SELECT id FROM programs WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
          [auth.organizationId, code],
        );
        if (existing?.[0]) {
          throwDuplicateResource('Program code already exists in this organization', AppError);
        }

        let insertResult;
        try {
          [insertResult] = await tx.execute(
            `INSERT INTO programs (organization_id, education_unit_id, code, name, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [auth.organizationId, educationUnitId, code, name],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Program code already exists in this organization', AppError);
          }
          throw err;
        }

        const programId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!programId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created program identifier', undefined, AppError);
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_PROGRAM_CREATED',
          targetType: 'program',
          targetRef: programId,
          metadata: { newStatus: 'active', hasEducationUnit: educationUnitId !== null },
          AppError,
        });

        return Object.freeze({
          id: programId,
          organizationId: auth.organizationId,
          educationUnitId,
          code,
          name,
          status: 'active',
        });
      });
    },

    async updateProgram({ authContext, organizationId, programId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(programId, 'programId', AppError);
      assertAllowedKeys(payload, PROGRAM_UPDATE_KEYS, 'program update payload', AppError);
      assertNonEmptyPatch(payload, 'program update payload', AppError);

      const nextUnitInput = payload.educationUnitId !== undefined
        ? normalizeOptionalPositiveId(payload.educationUnitId, 'educationUnitId', AppError)
        : undefined;
      const nextCodeInput = payload.code !== undefined
        ? normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError })
        : undefined;
      const nextNameInput = payload.name !== undefined
        ? normalizeTextField(payload.name, { fieldName: 'name', maxLength: 160, required: true, ErrorClass: AppError })
        : undefined;

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, education_unit_id, code, name, status, created_at, updated_at
           FROM programs
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Program not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Archived program cannot be modified', undefined, AppError);
        }

        const educationUnitId = nextUnitInput !== undefined
          ? nextUnitInput
          : (current.education_unit_id === null || current.education_unit_id === undefined
            ? null
            : String(current.education_unit_id));

        if (nextUnitInput !== undefined && nextUnitInput !== null) {
          await assertActiveUnitInOrg({ tx, organizationId: auth.organizationId, educationUnitId: nextUnitInput, AppError });
        }

        const code = nextCodeInput !== undefined ? nextCodeInput : current.code;
        const name = nextNameInput !== undefined ? nextNameInput : current.name;

        if (code !== current.code) {
          const [dupRows] = await tx.execute(
            'SELECT id FROM programs WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
            [auth.organizationId, code, id],
          );
          if (dupRows?.[0]) {
            throwDuplicateResource('Program code already exists in this organization', AppError);
          }
        }

        try {
          await tx.execute(
            `UPDATE programs
             SET education_unit_id = ?, code = ?, name = ?, updated_at = UTC_TIMESTAMP(3)
             WHERE id = ? AND organization_id = ?`,
            [educationUnitId, code, name, id, auth.organizationId],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Program code already exists in this organization', AppError);
          }
          throw err;
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_PROGRAM_UPDATED',
          targetType: 'program',
          targetRef: id,
          metadata: { updatedFields: Object.keys(payload).sort() },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          educationUnitId,
          code,
          name,
          status: current.status,
        });
      });
    },

    async archiveProgram({ authContext, organizationId, programId, requestId = null }) {
      const id = normalizePositiveId(programId, 'programId', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, education_unit_id, code, name, status, created_at, updated_at
           FROM programs
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Program not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Program is already archived', undefined, AppError);
        }

        await tx.execute(
          `UPDATE programs
           SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND organization_id = ?`,
          [id, auth.organizationId],
        );

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_PROGRAM_ARCHIVED',
          targetType: 'program',
          targetRef: id,
          metadata: { previousStatus: current.status, newStatus: 'archived' },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          educationUnitId: current.education_unit_id === null || current.education_unit_id === undefined
            ? null
            : String(current.education_unit_id),
          code: current.code,
          name: current.name,
          status: 'archived',
        });
      });
    },

    // --- Cohorts ---
    async listCohorts({ authContext, organizationId, query = {} }) {
      const statusFilter = query.status !== undefined && query.status !== ''
        ? assertEnumValue(query.status, COHORT_STATUS_SET, 'status', AppError)
        : null;
      const programFilter = normalizeOptionalPositiveId(query.programId, 'programId', AppError);

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: false,
          AppError,
        });

        const conditions = ['organization_id = ?'];
        const params = [auth.organizationId];
        if (statusFilter) {
          conditions.push('status = ?');
          params.push(statusFilter);
        }
        if (programFilter) {
          conditions.push('program_id = ?');
          params.push(programFilter);
        }

        const sql = `SELECT id, organization_id, program_id, code, name, term_label,
                  start_date, end_date, similarity_pool_key, status, created_at, updated_at
           FROM cohorts
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, COHORT_LIST);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY id ASC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toCohortDto), listed?.pagination));
      });
    },

    async createCohort({ authContext, organizationId, payload = {}, requestId = null }) {
      assertAllowedKeys(payload, COHORT_CREATE_KEYS, 'cohort payload', AppError);
      const programId = normalizeOptionalPositiveId(payload.programId, 'programId', AppError);
      const code = normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError });
      const name = normalizeTextField(payload.name, {
        fieldName: 'name',
        maxLength: 160,
        required: true,
        ErrorClass: AppError,
      });
      const termLabel = normalizeTextField(payload.termLabel, {
        fieldName: 'termLabel',
        maxLength: 80,
        required: true,
        ErrorClass: AppError,
      });
      const startDate = normalizeCalendarDate(payload.startDate, 'startDate', AppError);
      const endDate = normalizeCalendarDate(payload.endDate, 'endDate', AppError);
      assertValidDateRange(startDate, endDate, AppError);
      const similarityPoolKey = normalizeAsciiCode(payload.similarityPoolKey, {
        fieldName: 'similarityPoolKey',
        required: false,
        ErrorClass: AppError,
      });
      const status = payload.status !== undefined
        ? assertEnumValue(payload.status, COHORT_CREATE_STATUS_SET, 'status', AppError)
        : 'active';

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        await assertActiveProgramInOrg({ tx, organizationId: auth.organizationId, programId, AppError });

        const [existing] = await tx.execute(
          'SELECT id FROM cohorts WHERE organization_id = ? AND code = ? LIMIT 1 FOR SHARE',
          [auth.organizationId, code],
        );
        if (existing?.[0]) {
          throwDuplicateResource('Cohort code already exists in this organization', AppError);
        }

        let insertResult;
        try {
          [insertResult] = await tx.execute(
            `INSERT INTO cohorts (
               organization_id, program_id, code, name, term_label,
               start_date, end_date, similarity_pool_key, status,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [auth.organizationId, programId, code, name, termLabel, startDate, endDate, similarityPoolKey, status],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Cohort code already exists in this organization', AppError);
          }
          throw err;
        }

        const cohortId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!cohortId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created cohort identifier', undefined, AppError);
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_COHORT_CREATED',
          targetType: 'cohort',
          targetRef: cohortId,
          metadata: {
            newStatus: status,
            hasProgram: programId !== null,
            hasDateRange: startDate !== null && endDate !== null,
          },
          AppError,
        });

        return Object.freeze({
          id: cohortId,
          organizationId: auth.organizationId,
          programId,
          code,
          name,
          termLabel,
          startDate,
          endDate,
          similarityPoolKey,
          status,
        });
      });
    },

    async updateCohort({ authContext, organizationId, cohortId, payload = {}, requestId = null }) {
      const id = normalizePositiveId(cohortId, 'cohortId', AppError);
      assertAllowedKeys(payload, COHORT_UPDATE_KEYS, 'cohort update payload', AppError);
      assertNonEmptyPatch(payload, 'cohort update payload', AppError);

      const nextProgramInput = payload.programId !== undefined
        ? normalizeOptionalPositiveId(payload.programId, 'programId', AppError)
        : undefined;
      const nextCodeInput = payload.code !== undefined
        ? normalizeAsciiCode(payload.code, { fieldName: 'code', required: true, ErrorClass: AppError })
        : undefined;
      const nextNameInput = payload.name !== undefined
        ? normalizeTextField(payload.name, { fieldName: 'name', maxLength: 160, required: true, ErrorClass: AppError })
        : undefined;
      const nextTermLabelInput = payload.termLabel !== undefined
        ? normalizeTextField(payload.termLabel, { fieldName: 'termLabel', maxLength: 80, required: true, ErrorClass: AppError })
        : undefined;
      const nextStartDateInput = payload.startDate !== undefined
        ? normalizeCalendarDate(payload.startDate, 'startDate', AppError)
        : undefined;
      const nextEndDateInput = payload.endDate !== undefined
        ? normalizeCalendarDate(payload.endDate, 'endDate', AppError)
        : undefined;
      const nextPoolKeyInput = payload.similarityPoolKey !== undefined
        ? normalizeAsciiCode(payload.similarityPoolKey, { fieldName: 'similarityPoolKey', required: false, ErrorClass: AppError })
        : undefined;
      const nextStatusInput = payload.status !== undefined
        ? assertEnumValue(payload.status, COHORT_UPDATE_STATUS_SET, 'status', AppError)
        : undefined;

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, program_id, code, name, term_label,
                  start_date, end_date, similarity_pool_key, status, created_at, updated_at
           FROM cohorts
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Archived cohort cannot be modified', undefined, AppError);
        }

        const programId = nextProgramInput !== undefined
          ? nextProgramInput
          : (current.program_id === null || current.program_id === undefined ? null : String(current.program_id));
        if (nextProgramInput !== undefined && nextProgramInput !== null) {
          await assertActiveProgramInOrg({ tx, organizationId: auth.organizationId, programId: nextProgramInput, AppError });
        }

        const startDate = nextStartDateInput !== undefined ? nextStartDateInput : normalizeDbDateValue(current.start_date);
        const endDate = nextEndDateInput !== undefined ? nextEndDateInput : normalizeDbDateValue(current.end_date);
        assertValidDateRange(startDate, endDate, AppError);

        const code = nextCodeInput !== undefined ? nextCodeInput : current.code;
        const name = nextNameInput !== undefined ? nextNameInput : current.name;
        const termLabel = nextTermLabelInput !== undefined ? nextTermLabelInput : current.term_label;
        const similarityPoolKey = nextPoolKeyInput !== undefined ? nextPoolKeyInput : (current.similarity_pool_key ?? null);
        const status = nextStatusInput !== undefined ? nextStatusInput : current.status;

        if (code !== current.code) {
          const [dupRows] = await tx.execute(
            'SELECT id FROM cohorts WHERE organization_id = ? AND code = ? AND id <> ? LIMIT 1 FOR SHARE',
            [auth.organizationId, code, id],
          );
          if (dupRows?.[0]) {
            throwDuplicateResource('Cohort code already exists in this organization', AppError);
          }
        }

        try {
          await tx.execute(
            `UPDATE cohorts
             SET program_id = ?, code = ?, name = ?, term_label = ?,
                 start_date = ?, end_date = ?, similarity_pool_key = ?, status = ?,
                 updated_at = UTC_TIMESTAMP(3)
             WHERE id = ? AND organization_id = ?`,
            [programId, code, name, termLabel, startDate, endDate, similarityPoolKey, status, id, auth.organizationId],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Cohort code already exists in this organization', AppError);
          }
          throw err;
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_COHORT_UPDATED',
          targetType: 'cohort',
          targetRef: id,
          metadata: {
            previousStatus: current.status,
            newStatus: status,
            updatedFields: Object.keys(payload).sort(),
          },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          programId,
          code,
          name,
          termLabel,
          startDate,
          endDate,
          similarityPoolKey,
          status,
        });
      });
    },

    async archiveCohort({ authContext, organizationId, cohortId, requestId = null }) {
      const id = normalizePositiveId(cohortId, 'cohortId', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [rows] = await tx.execute(
          `SELECT id, organization_id, program_id, code, name, term_label,
                  start_date, end_date, similarity_pool_key, status, created_at, updated_at
           FROM cohorts
           WHERE id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [id, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }
        if (current.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Cohort is already archived', undefined, AppError);
        }

        await tx.execute(
          `UPDATE cohorts
           SET status = 'archived', updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND organization_id = ?`,
          [id, auth.organizationId],
        );

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_COHORT_ARCHIVED',
          targetType: 'cohort',
          targetRef: id,
          metadata: { previousStatus: current.status, newStatus: 'archived' },
          AppError,
        });

        return Object.freeze({
          id,
          organizationId: auth.organizationId,
          programId: current.program_id === null || current.program_id === undefined ? null : String(current.program_id),
          code: current.code,
          name: current.name,
          termLabel: current.term_label,
          startDate: normalizeDbDateValue(current.start_date),
          endDate: normalizeDbDateValue(current.end_date),
          similarityPoolKey: current.similarity_pool_key ?? null,
          status: 'archived',
        });
      });
    },

    // --- Cohort Memberships ---
    async listCohortMembers({ authContext, organizationId, cohortId, query = {} }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      const statusFilter = query.status !== undefined && query.status !== ''
        ? assertEnumValue(query.status, COHORT_MEMBER_STATUS_SET, 'status', AppError)
        : null;

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: false,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
          [normalizedCohortId, auth.organizationId],
        );
        if (!cohortRows?.[0]) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }

        const conditions = ['cm.cohort_id = ?'];
        const params = [normalizedCohortId];
        if (statusFilter) {
          conditions.push('cm.status = ?');
          params.push(statusFilter);
        }

        const sql = `SELECT cm.id, cm.cohort_id, cm.org_membership_id, cm.user_id, cm.status,
                  cm.enrolled_at, cm.revoked_at, cm.created_at, cm.updated_at, u.display_name
           FROM cohort_memberships cm JOIN users u ON u.id = cm.user_id
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, MEMBER_LIST);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY cm.id ASC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toCohortMemberDto), listed?.pagination));
      });
    },

    async addCohortMember({ authContext, organizationId, cohortId, payload = {}, requestId = null }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      assertAllowedKeys(payload, COHORT_MEMBER_ADD_KEYS, 'cohort member payload', AppError);
      const target = readTargetPerson(payload, AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id, organization_id, status FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR UPDATE',
          [normalizedCohortId, auth.organizationId],
        );
        const cohort = cohortRows?.[0] ?? null;
        if (!cohort) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }
        if (cohort.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Cannot enroll learners into an archived cohort', undefined, AppError);
        }

        const eligible = await assertEligibleTargetUserAndRole({
          tx,
          organizationId: auth.organizationId,
          targetUserId: await resolveTargetUserId(tx, auth.organizationId, target, AppError),
          requiredRoleCode: 'learner',
          AppError,
        });

        const [existing] = await tx.execute(
          'SELECT id, status FROM cohort_memberships WHERE cohort_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
          [normalizedCohortId, eligible.userId],
        );
        if (existing?.[0]) {
          throwDuplicateResource('Cohort membership already exists for this learner', AppError);
        }

        let insertResult;
        try {
          [insertResult] = await tx.execute(
            `INSERT INTO cohort_memberships (
               cohort_id, org_membership_id, user_id, status,
               enrolled_at, revoked_at, created_at, updated_at
             ) VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [normalizedCohortId, eligible.orgMembershipId, eligible.userId],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Cohort membership already exists for this learner', AppError);
          }
          throw err;
        }

        const membershipId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!membershipId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created cohort membership identifier', undefined, AppError);
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_COHORT_MEMBER_ADDED',
          targetType: 'cohort_membership',
          targetRef: membershipId,
          metadata: { cohortId: normalizedCohortId, newStatus: 'active' },
          AppError,
        });

        return Object.freeze({
          id: membershipId,
          cohortId: normalizedCohortId,
          orgMembershipId: eligible.orgMembershipId,
          userId: eligible.userId,
          status: 'active',
          revokedAt: null,
        });
      });
    },

    async revokeCohortMember({ authContext, organizationId, cohortId, membershipId, requestId = null }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      const normalizedMembershipId = normalizePositiveId(membershipId, 'membershipId', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
          [normalizedCohortId, auth.organizationId],
        );
        if (!cohortRows?.[0]) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }

        const [rows] = await tx.execute(
          `SELECT id, cohort_id, org_membership_id, user_id, status,
                  enrolled_at, revoked_at, created_at, updated_at
           FROM cohort_memberships
           WHERE id = ? AND cohort_id = ?
           LIMIT 1 FOR UPDATE`,
          [normalizedMembershipId, normalizedCohortId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort membership not found', undefined, AppError);
        }
        if (current.status === 'revoked') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Cohort membership is already revoked', undefined, AppError);
        }

        await tx.execute(
          `UPDATE cohort_memberships
           SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND cohort_id = ?`,
          [normalizedMembershipId, normalizedCohortId],
        );

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_COHORT_MEMBER_REVOKED',
          targetType: 'cohort_membership',
          targetRef: normalizedMembershipId,
          metadata: {
            cohortId: normalizedCohortId,
            previousStatus: current.status,
            newStatus: 'revoked',
          },
          AppError,
        });

        return Object.freeze({
          id: normalizedMembershipId,
          cohortId: normalizedCohortId,
          orgMembershipId: String(current.org_membership_id),
          userId: String(current.user_id),
          status: 'revoked',
        });
      });
    },

    // --- Instructor Assignments ---
    async listCohortInstructors({ authContext, organizationId, cohortId, query = {} }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      const statusFilter = query.status !== undefined && query.status !== ''
        ? assertEnumValue(query.status, INSTRUCTOR_STATUS_SET, 'status', AppError)
        : null;
      const roleScopeFilter = query.roleScope !== undefined && query.roleScope !== ''
        ? assertEnumValue(query.roleScope, INSTRUCTOR_ROLE_SCOPE_SET, 'roleScope', AppError)
        : null;

      return withTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: false,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
          [normalizedCohortId, auth.organizationId],
        );
        if (!cohortRows?.[0]) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }

        const conditions = ['ia.cohort_id = ?', 'ia.organization_id = ?'];
        const params = [normalizedCohortId, auth.organizationId];
        if (statusFilter) {
          conditions.push('ia.status = ?');
          params.push(statusFilter);
        }
        if (roleScopeFilter) {
          conditions.push('ia.role_scope = ?');
          params.push(roleScopeFilter);
        }

        const sql = `SELECT ia.id, ia.cohort_id, ia.org_membership_id, ia.user_id, ia.organization_id,
                  ia.role_scope, ia.status, ia.assigned_at, ia.revoked_at, ia.created_at, ia.updated_at, u.display_name
           FROM instructor_assignments ia JOIN users u ON u.id = ia.user_id
           WHERE ${conditions.join(' AND ')}`;
        const list = parseListQuery(query, INSTRUCTOR_LIST);
        const listed = list ? await runListQuery(tx, sql, params, list) : null;
        const rows = listed ? listed.rows : (await tx.execute(`${sql}
           ORDER BY ia.id ASC`, params))[0];
        return Object.freeze(withPagination((rows ?? []).map(toInstructorAssignmentDto), listed?.pagination));
      });
    },

    async addInstructorAssignment({ authContext, organizationId, cohortId, payload = {}, requestId = null }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      assertAllowedKeys(payload, INSTRUCTOR_ADD_KEYS, 'instructor assignment payload', AppError);
      const target = readTargetPerson(payload, AppError);
      const roleScope = assertEnumValue(payload.roleScope, INSTRUCTOR_ROLE_SCOPE_SET, 'roleScope', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id, organization_id, status FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR UPDATE',
          [normalizedCohortId, auth.organizationId],
        );
        const cohort = cohortRows?.[0] ?? null;
        if (!cohort) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }
        if (cohort.status === 'archived') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Cannot assign instructors to an archived cohort', undefined, AppError);
        }

        const eligible = await assertEligibleTargetUserAndRole({
          tx,
          organizationId: auth.organizationId,
          targetUserId: await resolveTargetUserId(tx, auth.organizationId, target, AppError),
          requiredRoleCode: roleScope,
          AppError,
        });

        const [existing] = await tx.execute(
          'SELECT id, status FROM instructor_assignments WHERE cohort_id = ? AND user_id = ? AND role_scope = ? LIMIT 1 FOR UPDATE',
          [normalizedCohortId, eligible.userId, roleScope],
        );
        if (existing?.[0]) {
          throwDuplicateResource('Instructor assignment already exists for this user, cohort, and role scope', AppError);
        }

        let insertResult;
        try {
          [insertResult] = await tx.execute(
            `INSERT INTO instructor_assignments (
               cohort_id, org_membership_id, user_id, organization_id, role_scope,
               status, assigned_at, revoked_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 'active', UTC_TIMESTAMP(3), NULL, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            [normalizedCohortId, eligible.orgMembershipId, eligible.userId, auth.organizationId, roleScope],
          );
        } catch (err) {
          if (isDuplicateEntryError(err)) {
            throwDuplicateResource('Instructor assignment already exists for this user, cohort, and role scope', AppError);
          }
          throw err;
        }

        const assignmentId = insertResult?.insertId !== undefined ? String(insertResult.insertId) : null;
        if (!assignmentId) {
          fail(500, 'INTERNAL_ERROR', 'Failed to obtain created instructor assignment identifier', undefined, AppError);
        }

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_INSTRUCTOR_ASSIGNED',
          targetType: 'instructor_assignment',
          targetRef: assignmentId,
          metadata: { cohortId: normalizedCohortId, roleScope, newStatus: 'active' },
          AppError,
        });

        return Object.freeze({
          id: assignmentId,
          cohortId: normalizedCohortId,
          orgMembershipId: eligible.orgMembershipId,
          userId: eligible.userId,
          organizationId: auth.organizationId,
          roleScope,
          status: 'active',
          revokedAt: null,
        });
      });
    },

    async revokeInstructorAssignment({ authContext, organizationId, cohortId, assignmentId, requestId = null }) {
      const normalizedCohortId = normalizePositiveId(cohortId, 'cohortId', AppError);
      const normalizedAssignmentId = normalizePositiveId(assignmentId, 'assignmentId', AppError);

      return withMutationTx(async (tx) => {
        const auth = await authorizeOrgMemberInTx({
          tx,
          authContext,
          organizationId,
          allowedRoles: ORG_ADMIN_ONLY_ROLES,
          isMutation: true,
          AppError,
        });

        const [cohortRows] = await tx.execute(
          'SELECT id FROM cohorts WHERE id = ? AND organization_id = ? LIMIT 1 FOR SHARE',
          [normalizedCohortId, auth.organizationId],
        );
        if (!cohortRows?.[0]) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Cohort not found', undefined, AppError);
        }

        const [rows] = await tx.execute(
          `SELECT id, cohort_id, org_membership_id, user_id, organization_id,
                  role_scope, status, assigned_at, revoked_at, created_at, updated_at
           FROM instructor_assignments
           WHERE id = ? AND cohort_id = ? AND organization_id = ?
           LIMIT 1 FOR UPDATE`,
          [normalizedAssignmentId, normalizedCohortId, auth.organizationId],
        );
        const current = rows?.[0] ?? null;
        if (!current) {
          fail(404, 'RESOURCE_NOT_FOUND', 'Instructor assignment not found', undefined, AppError);
        }
        if (current.status === 'revoked') {
          fail(409, 'INVALID_STATE_TRANSITION', 'Instructor assignment is already revoked', undefined, AppError);
        }

        await tx.execute(
          `UPDATE instructor_assignments
           SET status = 'revoked', revoked_at = UTC_TIMESTAMP(3), updated_at = UTC_TIMESTAMP(3)
           WHERE id = ? AND cohort_id = ? AND organization_id = ?`,
          [normalizedAssignmentId, normalizedCohortId, auth.organizationId],
        );

        await assertFailClosedAudit({
          auditWriter,
          tx,
          requestId,
          actorUserId: auth.actorUserId,
          organizationId: auth.organizationId,
          actionCode: 'EDU_INSTRUCTOR_REVOKED',
          targetType: 'instructor_assignment',
          targetRef: normalizedAssignmentId,
          metadata: {
            cohortId: normalizedCohortId,
            roleScope: current.role_scope,
            previousStatus: current.status,
            newStatus: 'revoked',
          },
          AppError,
        });

        return Object.freeze({
          id: normalizedAssignmentId,
          cohortId: normalizedCohortId,
          orgMembershipId: String(current.org_membership_id),
          userId: String(current.user_id),
          organizationId: auth.organizationId,
          roleScope: current.role_scope,
          status: 'revoked',
        });
      });
    },
  });
}
