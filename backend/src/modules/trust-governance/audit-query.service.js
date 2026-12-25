import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';

// Action codes visible through the audit viewer.
// support governance events are strictly platform-admin only (excluded from ORG_ACTION_CODES).
// The query viewer deliberately excludes raw metadata, reasons, actor IDs and target refs.
const ACTION_CODES = Object.freeze([
  'ACCOUNT_OWNER_SELF_CLOSED',
  'AUTH_EMAIL_VERIFICATION_RESEND',
  'AUTH_EMAIL_VERIFIED',
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGOUT',
  'AUTH_LOGOUT_ALL',
  'AUTH_PASSWORD_RESET_CONFIRM',
  'AUTH_PASSWORD_RESET_REQUEST',
  'AUTH_REGISTER',
  'AUTH_SESSION_LAZY_REVOKED',
  'AUTH_TOKEN_REUSE_DETECTED',
  'CLI_ADMIN_BOOTSTRAP',
  'CLI_PLATFORM_ADMIN_PROVISIONED',
  'PLATFORM_ROLE_REQUESTED',
  'PLATFORM_ROLE_REQUEST_APPROVED',
  'PLATFORM_ROLE_REQUEST_REJECTED',
  'PLATFORM_ROLE_REQUEST_CANCELLED',
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'PLATFORM_ORG_ADMIN_REVOKED',
  'PLATFORM_MODERATOR_GRANTED',
  'PLATFORM_MODERATOR_REVOKED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_STATUS_CHANGED',
  'ACCOUNT_DISABLED_PSEUDONYMIZED',
  'ACCOUNT_STATUS_CHANGED',
  'SUPPORT_APPROVAL_ISSUED',
  'SUPPORT_APPROVAL_REVOKED',
  'SUPPORT_AUDIENCE_NARROWED',
  'SUPPORT_DISCLOSURE_NOTICE_RELEASED',
  'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS',
]);
const ACTION_CODE_SET = new Set(ACTION_CODES);
const ORG_ACTION_CODES = Object.freeze([
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_STATUS_CHANGED',
]);
const PLATFORM_ACTION_CODES = Object.freeze([
  ...ORG_ACTION_CODES,
  'PLATFORM_MODERATOR_GRANTED',
  'PLATFORM_MODERATOR_REVOKED',
  'ACCOUNT_STATUS_CHANGED',
  'ACCOUNT_DISABLED_PSEUDONYMIZED',
  'ACCOUNT_OWNER_SELF_CLOSED',
  'SUPPORT_APPROVAL_ISSUED',
  'SUPPORT_APPROVAL_REVOKED',
  'SUPPORT_AUDIENCE_NARROWED',
  'SUPPORT_DISCLOSURE_NOTICE_RELEASED',
  'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS',
]);
const OUTCOMES = new Set(['success', 'denied', 'failed']);

function invalidQuery() {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Audit log query is invalid' });
}

function validDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw invalidQuery();
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw invalidQuery();
  return value;
}

function validateQuery({ dateFrom = null, dateTo = null, actionType = null, outcome = null, limit = 20, offset = 0, q = undefined, sortBy = undefined, sortOrder = undefined } = {}) {
  const cleanFrom = validDate(dateFrom);
  const cleanTo = validDate(dateTo);
  if ((cleanFrom && cleanTo && cleanFrom > cleanTo)
    || (actionType !== null && !ACTION_CODE_SET.has(actionType))
    || (outcome !== null && !OUTCOMES.has(outcome))
    || ![20, 100].includes(limit) || !Number.isInteger(offset) || offset < 0 || offset > 1_000_000) throw invalidQuery();
  if (sortBy !== undefined && !Object.hasOwn(AUDIT_SORTS, sortBy)) throw invalidQuery();
  return { dateFrom: cleanFrom, dateTo: cleanTo, actionType, outcome, limit, offset, q, sortBy, sortOrder };
}

function actor(row, roles = []) {
  return row ? {
    id: row.id,
    status: row.status,
    tokenVersion: normalizeTokenVersionDecimal(row.token_version),
    platformRoles: roles.map((item) => item.role_code),
  } : null;
}

const AUDIT_SORTS = Object.freeze({ createdAt: 'a.created_at', actionType: 'a.action_code' });

function buildFilters({ dateFrom, dateTo, actionType, outcome, q }, params) {
  const clauses = [];
  if (dateFrom) { clauses.push('a.created_at >= ?'); params.push(`${dateFrom} 00:00:00.000`); }
  if (dateTo) { clauses.push('a.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(`${dateTo} 00:00:00.000`); }
  if (actionType) { clauses.push('a.action_code = ?'); params.push(actionType); }
  if (outcome) { clauses.push('a.outcome = ?'); params.push(outcome); }
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/gu, '\\$&')}%`;
    clauses.push('(a.action_code LIKE ? OR a.target_type LIKE ?)');
    params.push(pattern, pattern);
  }
  return clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
}

function toDto(row) {
  return Object.freeze({
    auditId: String(row.auditId),
    actionType: row.actionCode,
    targetType: row.targetType,
    outcome: row.outcome,
    createdAt: row.createdAt,
  });
}

export function createAuditQueryService({ coordinator } = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function') throw new Error('Audit query service requires the shared authorization coordinator');

  async function list({ authContext, orgPublicId = null, dateFrom = null, dateTo = null, actionType = null, outcome = null, limit = 20, offset = 0, q = undefined, sortBy = undefined, sortOrder = undefined } = {}) {
    if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    const platformScope = orgPublicId === null;
    const scopedActions = platformScope ? PLATFORM_ACTION_CODES : ORG_ACTION_CODES;
    const query = validateQuery({ dateFrom, dateTo, actionType, outcome, limit, offset, q, sortBy, sortOrder });
    if (actionType && !scopedActions.includes(actionType)) throw invalidQuery();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [authContext.userId]);
        const user = users[0] ?? null;
        if (platformScope) {
          if (!user) return { user: null, orgScope: null };
          const [roles] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC", [user.id]);
          return { user: actor(user, roles), orgScope: null };
        }
        const [organizations] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1', [orgPublicId]);
        const organization = organizations[0] ?? null;
        if (!user || !organization) return { user: actor(user), orgScope: { requestedOrgId: organization?.id ?? null, organization: organization ? { id: organization.id, status: organization.status } : null, membership: null } };
        const [memberships] = await tx.execute('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1', [organization.id, user.id]);
        const membership = memberships[0] ?? null;
        const [roles] = membership
          ? await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [membership.id])
          : [[]];
        return {
          user: actor(user),
          orgScope: {
            requestedOrgId: organization.id,
            organization: { id: organization.id, status: organization.status },
            membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles: roles.map((role) => role.role_code) } : null,
          },
        };
      },
      authzCriteria: platformScope
        ? { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: false }
        : { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: ['org_admin'], isMutation: false },
      lockAuthorizedResources: async ({ tx, liveContext }) => {
        if (platformScope) {
          const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [authContext.userId]);
          const user = users[0] ?? null;
          if (!user) return { user: null, orgScope: null };
          const [roles] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [user.id]);
          return { user: actor(user, roles), orgScope: null };
        }
        const orgId = liveContext?.orgScope?.requestedOrgId;
        if (orgId === null || orgId === undefined) return liveContext;
        const [organizations] = await tx.execute('SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE', [orgId, orgPublicId]);
        const organization = organizations[0] ?? null;
        const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR SHARE', [authContext.userId]);
        const user = users[0] ?? null;
        if (!organization || !user) return { user: actor(user), orgScope: { requestedOrgId: organization?.id ?? null, organization: organization ? { id: organization.id, status: organization.status } : null, membership: null } };
        const [memberships] = await tx.execute('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR SHARE', [organization.id, user.id]);
        const membership = memberships[0] ?? null;
        const [roles] = membership
          ? await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE", [membership.id])
          : [[]];
        return {
          user: actor(user),
          orgScope: {
            requestedOrgId: organization.id,
            organization: { id: organization.id, status: organization.status },
            membership: membership ? { organizationId: membership.organization_id, userId: membership.user_id, status: membership.status, permissionVersion: normalizeTokenVersionDecimal(membership.permission_version), roles: roles.map((role) => role.role_code) } : null,
          },
        };
      },
      action: async ({ tx, liveContext }) => {
        const params = platformScope ? [...scopedActions] : [liveContext.orgScope.requestedOrgId, ...scopedActions];
        const actionPlaceholders = scopedActions.map(() => '?').join(', ');
        const where = platformScope ? `WHERE a.action_code IN (${actionPlaceholders})` : `WHERE a.organization_id = ? AND a.action_code IN (${actionPlaceholders})`;
        const clause = buildFilters(query, params);
        const [counts] = await tx.execute(`SELECT COUNT(*) AS total FROM audit_logs a ${where}${clause}`, params);
        const [rows] = await tx.execute(
          `SELECT a.id AS auditId, a.action_code AS actionCode, a.target_type AS targetType, a.outcome, a.created_at AS createdAt
           FROM audit_logs a ${where}${clause}
           ORDER BY ${AUDIT_SORTS[query.sortBy ?? 'createdAt']} ${query.sortOrder === 'asc' ? 'ASC' : 'DESC'}, a.id ${query.sortOrder === 'asc' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`,
          [...params, query.limit, query.offset],
        );
        return { items: rows.map(toDto), pagination: { limit: query.limit, offset: query.offset, total: Number(counts[0]?.total ?? 0) } };
      },
    });
  }

  return Object.freeze({ listOrganization: (input) => list({ ...input, orgPublicId: input?.orgPublicId }), listPlatform: (input) => list({ ...input, orgPublicId: null }) });
}

export const AUDIT_VIEW_ACTION_CODES = ACTION_CODES;
