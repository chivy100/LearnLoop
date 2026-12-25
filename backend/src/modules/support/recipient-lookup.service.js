import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';

export const RECIPIENT_LIMIT = 20;
const MAX_TERM = 100;

// Who may ask, and who may be listed, for each use of the lookup. The default is the original use.
const PURPOSES = Object.freeze({
  // Feedback and journal sharing: instructors and mentors other than the caller.
  mentor: Object.freeze({
    callerRoles: ['learner', 'instructor', 'mentor', 'org_admin'],
    excludeCaller: true,
    verifiedEmailOnly: true,
    roleCodes: ['instructor', 'mentor'],
    toResult: (row) => ({ userId: String(row.id), publicUserRef: row.public_id, displayName: row.display_name }),
  }),
  // Improvement proposal owner: anyone inside the organisation (not an outside partner).
  proposal_owner: Object.freeze({
    callerRoles: ['instructor', 'org_admin'],
    excludeCaller: false,
    verifiedEmailOnly: false,
    roleCodes: ['learner', 'instructor', 'mentor', 'org_admin'],
    toResult: (row) => ({ userId: String(row.id), displayName: row.display_name }),
  }),
});

/**
 * Read-only lookup of the instructors and mentors the caller may send feedback to, or share a
 * journal with, inside one organization. The caller's membership is checked on every request and
 * only identifiers and display names leave this service. The send and share operations still check
 * eligibility themselves: being listed here grants nothing.
 */
export function createRecipientLookupService({ coordinator } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createRecipientLookupService requires the shared authorization coordinator');
  }

  async function loadContext(tx, { actorUserId, organizationPublicId }) {
    const [[organization]] = await tx.execute('SELECT id, status FROM organizations WHERE public_id = ? LIMIT 1', [organizationPublicId]);
    const [[user]] = await tx.execute('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1', [actorUserId]);
    const [[membership]] = organization
      ? await tx.execute('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1', [organization.id, actorUserId])
      : [[]];
    const [roles] = membership
      ? await tx.execute("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC", [membership.id])
      : [[]];
    return {
      user: user ? { id: user.id, status: user.status, tokenVersion: normalizeTokenVersionDecimal(user.token_version) } : null,
      orgScope: {
        requestedOrgId: organization?.id ?? null,
        organization: organization ? { id: organization.id, status: organization.status } : null,
        membership: membership ? {
          organizationId: membership.organization_id,
          userId: membership.user_id,
          status: membership.status,
          permissionVersion: normalizeTokenVersionDecimal(membership.permission_version),
          roles: roles.map((row) => row.role_code),
        } : null,
        organizationPublicId,
      },
    };
  }

  return Object.freeze({
    async list({ authContext, organizationPublicId, query = {} } = {}) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      const { q = '', purpose = 'mentor', ...unknown } = query;
      if (Object.keys(unknown).length || typeof q !== 'string' || q.trim().length > MAX_TERM
        || typeof purpose !== 'string' || !Object.hasOwn(PURPOSES, purpose)) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Recipient query is invalid' });
      }
      const term = q.trim();
      const rule = PURPOSES[purpose];
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: rule.callerRoles, isMutation: false },
        action: async ({ tx, liveContext }) => {
          const conditions = ["om.organization_id = ?", "om.status = 'active'", "u.status = 'active'"];
          const params = [liveContext.orgScope.requestedOrgId];
          if (rule.excludeCaller) { conditions.push('u.id <> ?'); params.push(authContext.userId); }
          if (rule.verifiedEmailOnly) conditions.push('u.email_verified_at IS NOT NULL');
          if (rule.roleCodes) {
            conditions.push(`EXISTS (SELECT 1 FROM membership_roles mr WHERE mr.org_membership_id = om.id AND mr.status = 'active' AND mr.role_code IN (${rule.roleCodes.map((code) => `'${code}'`).join(', ')}))`);
          }
          if (term) { conditions.push('u.display_name LIKE ?'); params.push(`%${term.replace(/[\\%_]/gu, '\\$&')}%`); }
          const [rows] = await tx.execute(
            `SELECT u.id, u.public_id, u.display_name
               FROM org_memberships om JOIN users u ON u.id = om.user_id
              WHERE ${conditions.join(' AND ')}
              ORDER BY u.display_name ASC, u.id ASC LIMIT ${RECIPIENT_LIMIT}`,
            params,
          );
          return rows.map(rule.toResult);
        },
      });
    },
  });
}
