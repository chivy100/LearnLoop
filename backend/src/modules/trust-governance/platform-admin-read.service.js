import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';

const ORG_SORTS = Object.freeze({ name: 'o.name', status: 'o.status', createdAt: 'o.created_at' });
const USER_SORTS = Object.freeze({ displayName: 'u.display_name', createdAt: 'u.created_at' });
const STATUSES = new Set(['draft', 'approved', 'suspended']);
const USER_STATUSES = new Set(['pending_verification', 'active', 'suspended', 'disabled_pseudonymized']);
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

export function createPlatformAdminReadService({ coordinator } = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function') {
    throw new Error('Platform Admin read service requires the shared authorization coordinator');
  }

  async function withAdmin({ authContext, action }) {
    if (!authContext?.userId || typeof action !== 'function') throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const [users] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [authContext.userId]);
        const user = users[0];
        if (!user) return { user: null, orgScope: null };
        const [roles] = await tx.execute("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC", [user.id]);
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
    return withAdmin({ authContext, action: async ({ tx }) => {
      const where = [];
      const params = [];
      if (term) {
        where.push('(LOCATE(?, LOWER(o.name)) > 0 OR o.public_id = ?)');
        params.push(term, search.trim());
      }
      if (status) { where.push('o.status = ?'); params.push(status); }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [countRows] = await tx.execute(`SELECT COUNT(*) AS total FROM organizations o ${clause}`, params);
      const [rows] = await tx.execute(
        `SELECT o.public_id AS organizationPublicId, o.name, o.status, o.created_at AS createdAt,
           (SELECT COUNT(DISTINCT om.user_id)
            FROM org_memberships om
            JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
            JOIN users u ON u.id = om.user_id AND u.status = 'active' AND u.email_verified_at IS NOT NULL
            WHERE om.organization_id = o.id AND om.status = 'active') AS activeOrgAdminCount
         FROM organizations o ${clause}
         ORDER BY ${ORG_SORTS[sort]} ${direction === 'asc' ? 'ASC' : 'DESC'}, o.id ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      return { items: rows.map((row) => ({
        organizationPublicId: row.organizationPublicId,
        name: row.name,
        status: row.status,
        createdAt: row.createdAt,
        activeOrgAdminCount: Number(row.activeOrgAdminCount),
      })), pagination: { limit, offset, total: Number(countRows[0]?.total ?? 0) } };
    } });
  }

  async function listUsers({ authContext, search = '', status = null, emailVerified = null, platformRole = null, sort = 'displayName', direction = 'asc', limit = 20, offset = 0 } = {}) {
    validateCommon({ limit, offset, sort, direction }, USER_SORTS);
    if (typeof search !== 'string' || search.length > 255 || (status !== null && !USER_STATUSES.has(status))
      || (emailVerified !== null && typeof emailVerified !== 'boolean') || (platformRole !== null && !PLATFORM_ROLES.has(platformRole))) throw invalidQuery();
    const rawTerm = search.trim();
    const term = rawTerm.normalize('NFC').toLocaleLowerCase('en-US');
    return withAdmin({ authContext, action: async ({ tx }) => {
      const where = [];
      const params = [];
      if (term) {
        where.push('(u.public_id = ? OR LOCATE(?, LOWER(u.email_normalized)) > 0 OR LOCATE(?, LOWER(u.display_name)) > 0)');
        params.push(rawTerm, term, term);
      }
      if (status) { where.push('u.status = ?'); params.push(status); }
      if (emailVerified !== null) where.push(emailVerified ? 'u.email_verified_at IS NOT NULL' : 'u.email_verified_at IS NULL');
      if (platformRole) {
        where.push("EXISTS (SELECT 1 FROM platform_role_grants rf WHERE rf.user_id = u.id AND rf.role_code = ? AND rf.status = 'active')");
        params.push(platformRole);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const [countRows] = await tx.execute(`SELECT COUNT(*) AS total FROM users u ${clause}`, params);
      const [rows] = await tx.execute(
        `SELECT u.id, u.public_id AS userPublicId, u.display_name AS displayName, u.email_display AS email,
           (u.email_verified_at IS NOT NULL) AS emailVerified, u.status, u.created_at AS createdAt
         FROM users u ${clause}
         ORDER BY ${USER_SORTS[sort]} ${direction === 'asc' ? 'ASC' : 'DESC'}, u.id ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      );
      const ids = rows.map((row) => row.id);
      const roleRows = ids.length
        ? (await tx.execute(`SELECT user_id, role_code FROM platform_role_grants WHERE status = 'active' AND user_id IN (${ids.map(() => '?').join(', ')}) ORDER BY user_id ASC, role_code ASC`, ids))[0]
        : [];
      const rolesByUser = new Map();
      for (const role of roleRows) {
        const id = String(role.user_id);
        const roles = rolesByUser.get(id) ?? [];
        roles.push(role.role_code);
        rolesByUser.set(id, roles);
      }
      return { items: rows.map((row) => ({
        userPublicId: row.userPublicId,
        displayName: row.displayName,
        email: row.email,
        emailVerified: Boolean(row.emailVerified),
        status: row.status,
        platformRoles: (rolesByUser.get(String(row.id)) ?? []).filter((role) => role !== 'learner'),
        createdAt: row.createdAt,
      })), pagination: { limit, offset, total: Number(countRows[0]?.total ?? 0) } };
    } });
  }

  /** Who administers one organization, so a Platform Admin can replace or remove them. */
  async function listOrgAdmins({ authContext, organizationPublicId }) {
    return withAdmin({ authContext, action: async ({ tx }) => {
      const [rows] = await tx.execute(
        `SELECT u.public_id AS userId, u.display_name AS displayName, u.email_display AS email, u.status
         FROM organizations o
         JOIN org_memberships om ON om.organization_id = o.id AND om.status = 'active'
         JOIN membership_roles mr ON mr.org_membership_id = om.id AND mr.role_code = 'org_admin' AND mr.status = 'active'
         JOIN users u ON u.id = om.user_id
         WHERE o.public_id = ?
         ORDER BY u.display_name ASC, u.id ASC`,
        [organizationPublicId],
      );
      return { items: rows.map((row) => ({ userId: row.userId, displayName: row.displayName, email: row.email, status: row.status })) };
    } });
  }

  return Object.freeze({ listOrganizations, listUsers, listOrgAdmins });
}
