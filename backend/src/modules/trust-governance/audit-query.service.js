import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';

// Action codes visible through the audit viewer.
// Platform Audit and Organization Audit have explicit, separate allowlists.
// Support operational events, Growth private events, Community group events, and Education
// operational events stay excluded unless explicitly approved for a scope.
// The query viewer deliberately excludes raw metadata, reasons, actor IDs and target refs.
export const ORG_ACTION_CODES = Object.freeze([
  'ORG_MEMBER_DIRECT_ASSIGNMENT',
  'ORG_MEMBER_LEFT',
  'ORG_MEMBER_MEMBERSHIP_REVOKED',
  'ORG_MEMBER_ROLES_UPDATED',
  'ORG_SHARE_GRANTED',
  'ORG_SHARE_REVOKED',
  'PLATFORM_ORG_ADMIN_ASSIGNED',
  'PLATFORM_ORG_DRAFT_CREATED',
  'PLATFORM_ORG_STATUS_CHANGED',
  'SUPPORT_CASE_REASSIGNED',
]);
export const PLATFORM_ACTION_CODES = Object.freeze([
  ...ORG_ACTION_CODES,
  // Auth security events (platform admin oversight only; metadata stripped by toDto).
  'AUTH_EMAIL_VERIFICATION_RESEND',
  'AUTH_EMAIL_VERIFIED',
  'AUTH_LOGIN_FAILED',
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGOUT',
  'AUTH_LOGOUT_ALL',
  'AUTH_PASSWORD_RESET_CONFIRM',
  'AUTH_PASSWORD_RESET_REQUEST',
  'AUTH_REGISTER',
  'AUTH_SESSION_LAZY_REVOKED',
  'AUTH_TOKEN_REUSE_DETECTED',
  // CLI and platform governance events.
  'CLI_ADMIN_BOOTSTRAP',
  'CLI_PLATFORM_ROLE_OPERATOR_APPROVAL',
  'PLATFORM_ORG_ADMIN_REVOKED',
  'PLATFORM_MODERATOR_GRANTED',
  'PLATFORM_MODERATOR_REVOKED',
  'PLATFORM_ROLE_APPROVAL_RECORDED',
  'PLATFORM_ROLE_APPROVER_RECUSED',
  'PLATFORM_ROLE_REQUESTED',
  'PLATFORM_ROLE_REQUEST_CANCELLED',
  'PLATFORM_ROLE_REQUEST_REJECTED',
  'ACCOUNT_SECURITY_INCIDENT_REVIEWED',
  // Account lifecycle events.
  'ACCOUNT_DISABLED_PSEUDONYMIZED',
  'ACCOUNT_OWNER_SELF_CLOSED',
  'ACCOUNT_STATUS_CHANGED',
  // Support exceptional governance events (metadata-only; sender events remain excluded).
  'SUPPORT_AUDIENCE_NARROWED',
  'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS',
  // Platform-global market source & import administration events.
  'MARKET_IMPORT_BATCH_CANCELLED',
  'MARKET_IMPORT_BATCH_COMMITTED',
  'MARKET_SOURCE_CREATED',
  'MARKET_SOURCE_STATUS_CHANGED',
  'MARKET_SOURCE_UPDATED',
  'MARKET_SYNC_FETCH_STARTED',
  // Platform-global taxonomy administration events.
  'TAXONOMY_ALIAS_CREATED',
  'TAXONOMY_ALIAS_DELETED',
  'TAXONOMY_PROPOSAL_APPROVED',
  'TAXONOMY_PROPOSAL_CREATED',
  'TAXONOMY_PROPOSAL_REJECTED',
  'TAXONOMY_REQUIREMENT_CREATED',
  'TAXONOMY_REQUIREMENT_DELETED',
  'TAXONOMY_ROLE_CREATED',
  'TAXONOMY_ROLE_DEPRECATED',
  'TAXONOMY_ROLE_UPDATED',
  'TAXONOMY_SKILL_CREATED',
  'TAXONOMY_SKILL_DEPRECATED',
  'TAXONOMY_SKILL_UPDATED',
]);
const ACTION_CODES = PLATFORM_ACTION_CODES;
const ACTION_CODE_SET = new Set(ACTION_CODES);
const OUTCOMES = new Set(['success', 'denied', 'failed']);
const AUDIT_SORTS = Object.freeze({ createdAt: 'a.created_at', actionType: 'a.action_code' });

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

function toDto(row) {
  return Object.freeze({
    auditId: String(row.auditId),
    actionType: row.actionCode,
    targetType: row.targetType,
    outcome: row.outcome,
    createdAt: row.createdAt,
  });
}

export function createAuditQueryService({ coordinator, repository = createTrustGovernanceRepository() } = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function') throw new Error('Audit query service requires the shared authorization coordinator');

  async function list({ authContext, orgPublicId = null, dateFrom = null, dateTo = null, actionType = null, outcome = null, limit = 20, offset = 0, q = undefined, sortBy = undefined, sortOrder = undefined } = {}) {
    if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    const platformScope = orgPublicId === null;
    const scopedActions = platformScope ? PLATFORM_ACTION_CODES : ORG_ACTION_CODES;
    const query = validateQuery({ dateFrom, dateTo, actionType, outcome, limit, offset, q, sortBy, sortOrder });
    if (actionType && !scopedActions.includes(actionType)) throw invalidQuery();
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const user = await repository.findUserAuthById(tx, authContext.userId);
        if (platformScope) {
          if (!user) return { user: null, orgScope: null };
          const roles = await repository.findActivePlatformRoles(tx, user.id);
          return { user: actor(user, roles), orgScope: null };
        }
        const organization = await repository.findOrganizationByPublicId(tx, orgPublicId);
        if (!user || !organization) return { user: actor(user), orgScope: { requestedOrgId: organization?.id ?? null, organization: organization ? { id: organization.id, status: organization.status } : null, membership: null } };
        const membership = await repository.findOrgMembership(tx, organization.id, user.id);
        const roles = membership ? await repository.findActiveMembershipRoles(tx, membership.id) : [];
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
          const user = await repository.findUserAuthById(tx, authContext.userId, { lock: 'FOR SHARE', includeLimit: false });
          if (!user) return { user: null, orgScope: null };
          const roles = await repository.findActivePlatformRoles(tx, user.id, { lock: 'FOR SHARE' });
          return { user: actor(user, roles), orgScope: null };
        }
        const orgId = liveContext?.orgScope?.requestedOrgId;
        if (orgId === null || orgId === undefined) return liveContext;
        const organization = await repository.lockOrganizationByIdAndPublicId(tx, orgId, orgPublicId, 'FOR SHARE');
        const user = await repository.findUserAuthById(tx, authContext.userId, { lock: 'FOR SHARE', includeLimit: false });
        if (!organization || !user) return { user: actor(user), orgScope: { requestedOrgId: organization?.id ?? null, organization: organization ? { id: organization.id, status: organization.status } : null, membership: null } };
        const membership = await repository.findOrgMembership(tx, organization.id, user.id, { lock: 'FOR SHARE', includeLimit: false });
        const roles = membership ? await repository.findActiveMembershipRoles(tx, membership.id, { lock: 'FOR SHARE' }) : [];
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
        const { rows, total } = await repository.listAuditLogs(tx, {
          platformScope,
          orgId: liveContext?.orgScope?.requestedOrgId ?? null,
          scopedActions,
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          actionType: query.actionType,
          outcome: query.outcome,
          q: query.q,
          sortColumn: AUDIT_SORTS[query.sortBy ?? 'createdAt'],
          sortDirection: query.sortOrder === 'asc' ? 'ASC' : 'DESC',
          limit: query.limit,
          offset: query.offset,
        });
        return { items: rows.map(toDto), pagination: { limit: query.limit, offset: query.offset, total } };
      },
    });
  }

  return Object.freeze({ listOrganization: (input) => list({ ...input, orgPublicId: input?.orgPublicId }), listPlatform: (input) => list({ ...input, orgPublicId: null }) });
}

export const AUDIT_VIEW_ACTION_CODES = ACTION_CODES;
