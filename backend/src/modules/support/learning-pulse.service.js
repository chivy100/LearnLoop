import { parseListQuery } from '../../shared/list-query.js';
import { AppError } from '../../http/error-envelope.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { parseLearningPulse } from './learning-pulse.schemas.js';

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

async function loadOrgContext(tx, { userId, organizationPublicId, lock = false }) {
  const lockClause = lock ? ' FOR SHARE' : '';
  const [organizations] = await tx.execute(
    `SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1${lockClause}`,
    [organizationPublicId],
  );
  const organization = organizations[0] ?? null;
  const [users] = await tx.execute(
    `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1${lockClause}`,
    [userId],
  );
  const user = users[0] ?? null;
  if (!organization) return orgContext(null, user, null, [], organizationPublicId);
  const [memberships] = await tx.execute(
    `SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version
     FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1${lockClause}`,
    [organization.id, userId],
  );
  const membership = memberships[0] ?? null;
  let roles = [];
  if (membership) {
    const [roleRows] = await tx.execute(
      `SELECT role_code FROM membership_roles
       WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC${lockClause}`,
      [membership.id],
    );
    roles = roleRows.map((row) => row.role_code);
  }
  return orgContext(organization, user, membership, roles, organizationPublicId);
}

async function loadPersonalContext(tx, userId, lock = false) {
  const [rows] = await tx.execute(
    `SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1${lock ? ' FOR SHARE' : ''}`,
    [userId],
  );
  return { user: userSnapshot(rows[0] ?? null), orgScope: null };
}

function requireIdentity(authContext) {
  if (!authContext?.userId) {
    throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
  }
}

const PULSE_LIST = Object.freeze({ search: ['progress_note', 'difficult_topic'], sorts: { submittedAt: 'submitted_at', confidence: 'confidence_score' }, defaultSort: 'submittedAt', defaultOrder: 'desc', tiebreak: 'id' });

export function createLearningPulseService({ coordinator, repository } = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('Learning Pulse requires the shared authorization coordinator');
  }
  if (!repository || typeof repository.create !== 'function' || typeof repository.list !== 'function') {
    throw new Error('Learning Pulse requires a repository');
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
          const data = await repository.create(tx, { userId: authContext.userId, organizationId, input: parsed });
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
