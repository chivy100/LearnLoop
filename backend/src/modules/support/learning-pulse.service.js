import { parseListQuery } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { createLearningPulseRepository } from './learning-pulse.repository.js';
import { parseLearningPulse } from './learning-pulse.schemas.js';
import { chooseCohortId } from './cohort-choice.js';

function userSnapshot(row) {
  return row ? {
    id: row.id,
    status: row.status,
    tokenVersion: normalizeTokenVersionDecimal(row.token_version),
  } : null;
}

function orgContext(organization, user, membership, roles, organizationPublicId) {
  return {
    user: userSnapshot(user),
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

function requireIdentity(authContext) {
  if (!authContext?.userId) {
    throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
  }
}

const PULSE_LIST = Object.freeze({ search: ['progress_note', 'difficult_topic'], sorts: { submittedAt: 'submitted_at', confidence: 'confidence_score' }, defaultSort: 'submittedAt', defaultOrder: 'desc', tiebreak: 'id' });

export function createLearningPulseService({ coordinator, repository = createLearningPulseRepository() } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('Learning Pulse requires the shared authorization coordinator');
  }
  if (!repository || typeof repository.create !== 'function' || typeof repository.list !== 'function') {
    throw new Error('Learning Pulse requires a repository');
  }

  async function loadOrgContext(tx, { userId, organizationPublicId, lock = false }) {
    const organization = await repository.findOrganizationByPublicId(tx, organizationPublicId, { lock });
    const user = await repository.findUserById(tx, userId, { lock });
    if (!organization) return orgContext(null, user, null, [], organizationPublicId);
    const membership = await repository.findOrgMembership(tx, organization.id, userId, { lock });
    const roles = membership ? await repository.findActiveOrgRoles(tx, membership.id, { lock }) : [];
    return orgContext(organization, user, membership, roles, organizationPublicId);
  }

  async function loadPersonalContext(tx, userId, lock = false) {
    const user = await repository.findUserById(tx, userId, { lock });
    return { user: userSnapshot(user), orgScope: null };
  }

  async function execute({ authContext, organizationPublicId = null, input, operation, query = undefined }) {
    const list = operation === 'list' ? parseListQuery(query, PULSE_LIST) : null;
    requireIdentity(authContext);
    const parsed = input === undefined ? null : parseLearningPulse(input);
    const orgScoped = organizationPublicId !== null;
    return coordinator.runAuthorizedTransaction({
      loadContext: (tx) => (orgScoped
        ? loadOrgContext(tx, { userId: authContext.userId, organizationPublicId })
        : loadPersonalContext(tx, authContext.userId)),
      lockAuthorizedResources: (args) => (orgScoped
        ? loadOrgContext(args.tx, { userId: authContext.userId, organizationPublicId, lock: true })
        : loadPersonalContext(args.tx, authContext.userId, true)),
      authzCriteria: {
        expectedTokenVersion: authContext.tokenVersion,
        ...(orgScoped ? { requiredOrgRoles: ['learner'], isMutation: operation === 'create' } : {}),
      },
      action: async ({ tx, liveContext }) => {
        if (!liveContext.user) {
          throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
        }
        const organizationId = orgScoped ? liveContext.orgScope.requestedOrgId : null;
        if (operation === 'create') {
          if (!orgScoped && parsed.cohortId !== null) {
            throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'A class belongs to an organization check-in' });
          }
          const cohortId = orgScoped
            ? chooseCohortId(await repository.listLearningCohorts(tx, { userId: authContext.userId, organizationId }), parsed.cohortId)
            : null;
          const data = await repository.create(tx, { userId: authContext.userId, organizationId, cohortId, input: parsed });
          return { statusCode: 201, data };
        }
        const owner = { userId: authContext.userId, organizationId };
        return { statusCode: 200, data: list ? await repository.list(tx, { ...owner, list }) : { items: await repository.list(tx, owner) } };
      },
    });
  }

  return Object.freeze({
    create: (args) => execute({ ...args, operation: 'create' }),
    list: (args) => execute({ ...args, operation: 'list' }),
  });
}
