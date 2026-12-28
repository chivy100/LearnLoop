import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createSupportRepository } from './support.repository.js';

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
    toResult: (row) => ({ userId: String(row.id), publicUserRef: row.public_id, displayName: row.display_name, ...(Number(row.inCohort ?? 0) ? { inCohort: true } : {}) }),
  }),
  // Improvement proposal owner: anyone inside the organisation (not an outside partner).
  proposal_owner: Object.freeze({
    callerRoles: ['instructor', 'org_admin'],
    excludeCaller: false,
    verifiedEmailOnly: false,
    roleCodes: ['learner', 'instructor', 'mentor', 'org_admin'],
    toResult: (row) => ({ userId: String(row.id), displayName: row.display_name, roles: String(row.roleCodes ?? '').split(',').filter(Boolean) }),
  }),
  // Support case handler reassignment: Org Admin picks an active verified handler inside the same org.
  support_handler: Object.freeze({
    callerRoles: ['org_admin'],
    excludeCaller: false,
    verifiedEmailOnly: true,
    roleCodes: ['instructor', 'mentor', 'org_admin'],
    toResult: (row) => ({ userId: String(row.id), publicUserRef: row.public_id, displayName: row.display_name }),
  }),
});

/**
 * Read-only lookup of the instructors and mentors the caller may send feedback to, or share a
 * journal with, inside one organization. The caller's membership is checked on every request and
 * only identifiers and display names leave this service. The send and share operations still check
 * eligibility themselves: being listed here grants nothing.
 */
export function createRecipientLookupService({ coordinator, repository = createSupportRepository() } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createRecipientLookupService requires the shared authorization coordinator');
  }
  if (!repository || typeof repository.listEligibleRecipients !== 'function') {
    throw new Error('createRecipientLookupService requires a repository');
  }

  async function loadContext(tx, { actorUserId, organizationPublicId }) {
    const organization = await repository.findOrganizationSummaryByPublicId(tx, organizationPublicId);
    const user = await repository.findUserById(tx, actorUserId);
    const membership = organization ? await repository.findOrgMembership(tx, organization.id, actorUserId) : null;
    const roles = membership ? await repository.findActiveOrgRoles(tx, membership.id) : [];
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
          roles,
        } : null,
        organizationPublicId,
      },
    };
  }

  return Object.freeze({
    async list({ authContext, organizationPublicId, query = {} } = {}) {
      if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      // `cohortId` only puts that class's instructors and mentors first; it grants and hides nothing.
      const { q = '', purpose = 'mentor', cohortId = null, ...unknown } = query;
      if (Object.keys(unknown).length || typeof q !== 'string' || q.trim().length > MAX_TERM
        || (cohortId !== null && (typeof cohortId !== 'string' || !/^[1-9]\d{0,19}$/u.test(cohortId) || purpose !== 'mentor'))
        || typeof purpose !== 'string' || !Object.hasOwn(PURPOSES, purpose)) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Recipient query is invalid' });
      }
      const term = q.trim();
      const rule = PURPOSES[purpose];
      return coordinator.runAuthorizedTransaction({
        loadContext: (tx) => loadContext(tx, { actorUserId: authContext.userId, organizationPublicId }),
        authzCriteria: { expectedTokenVersion: authContext.tokenVersion, requiredOrgRoles: rule.callerRoles, isMutation: false },
        action: async ({ tx, liveContext }) => {
          const rows = await repository.listEligibleRecipients(tx, {
            organizationId: liveContext.orgScope.requestedOrgId,
            excludeUserId: rule.excludeCaller ? authContext.userId : null,
            verifiedEmailOnly: rule.verifiedEmailOnly,
            roleCodes: rule.roleCodes,
            term,
            priorityCohortId: cohortId,
            limit: RECIPIENT_LIMIT,
          });
          return rows.map(rule.toResult);
        },
      });
    },
  });
}
