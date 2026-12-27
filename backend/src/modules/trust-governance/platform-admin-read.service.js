import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';

const ORG_SORTS = Object.freeze({ name: 'o.name', status: 'o.status', createdAt: 'o.created_at' });
const USER_SORTS = Object.freeze({ displayName: 'u.display_name', createdAt: 'u.created_at' });
const STATUSES = new Set(['draft', 'approved', 'suspended']);
const USER_STATUSES = new Set(['pending_verification', 'active', 'suspended', 'disabled_pseudonymized']);
const SUCCESSOR_LIMIT = 50;
const PLATFORM_ROLES = new Set(['learner', 'platform_moderator', 'platform_admin']);

function invalidQuery() {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Administration list query is invalid' });
}

function loadActor(row, roles) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    tokenVersion: normalizeTokenVersionDecimal(row.token_version),
    platformRoles: roles.map((role) => role.role_code),
  };
}

function validateCommon({ limit, offset, sort, direction }, sortOptions) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0
    || !Object.hasOwn(sortOptions, sort) || !['asc', 'desc'].includes(direction)) throw invalidQuery();
}

export function createPlatformAdminReadService({ coordinator, repository = createTrustGovernanceRepository() } = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function') {
    throw new Error('Platform Admin read service requires the shared authorization coordinator');
  }

  async function withAdmin({ authContext, action }) {
    if (!authContext?.userId || typeof action !== 'function') throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const user = await repository.findUserAuthById(tx, authContext.userId);
        if (!user) return { user: null, orgScope: null };
        const roles = await repository.findActivePlatformRoles(tx, user.id);
        return { user: loadActor(user, roles), orgScope: null };
      },
      authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: false },
      action,
    });
  }

  async function listOrganizations({ authContext, search = '', status = null, sort = 'name', direction = 'asc', limit = 20, offset = 0 } = {}) {
    validateCommon({ limit, offset, sort, direction }, ORG_SORTS);
    if (typeof search !== 'string' || search.length > 200 || (status !== null && !STATUSES.has(status))) throw invalidQuery();
    const term = search.normalize('NFC').trim().toLocaleLowerCase('en-US');
    return withAdmin({
      authContext,
      action: async ({ tx }) => {
        const { rows, total } = await repository.listOrganizations(tx, {
          term,
          rawSearch: search.trim(),
          status,
          sortColumn: ORG_SORTS[sort],
          direction,
          limit,
          offset,
        });
        return {
          items: rows.map((row) => ({
            organizationPublicId: row.organizationPublicId,
            name: row.name,
            status: row.status,
            createdAt: row.createdAt,
            activeOrgAdminCount: Number(row.activeOrgAdminCount),
          })),
          pagination: { limit, offset, total },
        };
      },
    });
  }

  async function listUsers({ authContext, search = '', status = null, emailVerified = null, platformRole = null, sort = 'displayName', direction = 'asc', limit = 20, offset = 0 } = {}) {
    validateCommon({ limit, offset, sort, direction }, USER_SORTS);
    if (typeof search !== 'string' || search.length > 255 || (status !== null && !USER_STATUSES.has(status))
      || (emailVerified !== null && typeof emailVerified !== 'boolean') || (platformRole !== null && !PLATFORM_ROLES.has(platformRole))) throw invalidQuery();
    const rawTerm = search.trim();
    const term = rawTerm.normalize('NFC').toLocaleLowerCase('en-US');
    return withAdmin({
      authContext,
      action: async ({ tx }) => {
        const { rows, total } = await repository.listUsers(tx, {
          term,
          rawTerm,
          status,
          emailVerified,
          platformRole,
          sortColumn: USER_SORTS[sort],
          direction,
          limit,
          offset,
        });
        const ids = rows.map((row) => row.id);
        const roleRows = await repository.findActivePlatformRoleGrantsByUserIds(tx, ids);
        const rolesByUser = new Map();
        for (const role of roleRows) {
          const id = String(role.user_id);
          const roles = rolesByUser.get(id) ?? [];
          roles.push(role.role_code);
          rolesByUser.set(id, roles);
        }
        return {
          items: rows.map((row) => ({
            userPublicId: row.userPublicId,
            displayName: row.displayName,
            email: row.email,
            emailVerified: Boolean(row.emailVerified),
            status: row.status,
            platformRoles: (rolesByUser.get(String(row.id)) ?? []).filter((role) => role !== 'learner'),
            createdAt: row.createdAt,
          })),
          pagination: { limit, offset, total },
        };
      },
    });
  }

  /** Who administers one organization, so a Platform Admin can replace or remove them. */
  async function listOrgAdmins({ authContext, organizationPublicId }) {
    return withAdmin({
      authContext,
      action: async ({ tx }) => {
        const rows = await repository.listOrgAdminsByPublicId(tx, organizationPublicId);
        return { items: rows.map((row) => ({ userId: row.userId, displayName: row.displayName, email: row.email, status: row.status })) };
      },
    });
  }

  /** Groups that need a new owner before the account can close, each with the members who may take over. */
  async function listClosureSuccessors({ authContext, userPublicId, search = '' }) {
    const term = search.normalize('NFC').trim().toLocaleLowerCase('en-US');
    return withAdmin({
      authContext,
      action: async ({ tx }) => {
        const items = [];
        for (const group of await repository.listSoleOwnedGroups(tx, userPublicId)) {
          const find = (filter, limit) => repository.listGroupSuccessorCandidates(tx, {
            groupId: group.id,
            excludedUserPublicId: userPublicId,
            orgRestricted: group.visibility === 'org_restricted',
            term: filter,
            limit,
          });
          const everyone = await find('', SUCCESSOR_LIMIT + 1);
          // Another owner keeps the group running; a group with nobody left is archived by the closure.
          if (everyone.length === 0 || everyone[0].roleCode === 'group_owner') continue;
          const matching = term ? await find(term, SUCCESSOR_LIMIT + 1) : everyone;
          items.push({
            groupPublicId: group.groupPublicId,
            groupName: group.groupName,
            candidates: matching.slice(0, SUCCESSOR_LIMIT).map((row) => ({ userPublicId: row.userPublicId, displayName: row.displayName })),
            hasMore: matching.length > SUCCESSOR_LIMIT,
          });
        }
        return { items };
      },
    });
  }

  return Object.freeze({ listOrganizations, listUsers, listOrgAdmins, listClosureSuccessors });
}
