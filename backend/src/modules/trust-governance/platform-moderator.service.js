import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../identity/jwt.service.js';
import { verifyTransactionalPasswordStepUp } from '../identity/transactional-password-step-up.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';
import { createNotificationWriter } from '../notifications/notification.writer.js';

function invalidInput() {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Platform Moderator action is invalid' });
}

function targetNotFound() {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'User account not found' });
}

function activeGrantConflict() {
  return new AppError({ statusCode: 409, code: 'PLATFORM_ROLE_ALREADY_ACTIVE', message: 'Platform Moderator is already active' });
}

function inactiveGrantConflict() {
  return new AppError({ statusCode: 409, code: 'PLATFORM_ROLE_NOT_ACTIVE', message: 'Platform Moderator is not active' });
}

function loadUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    publicId: row.public_id,
    status: row.status,
    tokenVersion: normalizeTokenVersionDecimal(row.token_version),
  };
}

export function createPlatformModeratorService({
  coordinator,
  verifyStepUp = verifyTransactionalPasswordStepUp,
  repository = createTrustGovernanceRepository(),
  notifier = createNotificationWriter(),
} = {}) {
  if (!coordinator || typeof coordinator.runAuthorizedTransaction !== 'function') {
    throw new Error('createPlatformModeratorService requires the shared authz transaction coordinator');
  }
  if (typeof verifyStepUp !== 'function') {
    throw new Error('createPlatformModeratorService requires a password step-up verifier');
  }

  async function updateGrant({ authContext, targetUserPublicId, action, roleCode, reason, requestId, stepUpPassword }) {
    if (
      !authContext?.userId
      || typeof targetUserPublicId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUserPublicId)
      || !['grant', 'revoke'].includes(action)
      || roleCode !== 'PLATFORM_MODERATOR'
      || typeof reason !== 'string'
      || reason.trim() === ''
      || reason.trim().length > 500
      || /[\u0000-\u001F\u007F]/u.test(reason)
      || typeof stepUpPassword !== 'string'
      || stepUpPassword.length === 0
    ) throw invalidInput();

    const normalizedRole = 'platform_moderator';
    return coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const actor = loadUser(await repository.findUserWithPublicIdById(tx, authContext.userId));
        if (!actor) return { user: null, orgScope: null };
        const roles = await repository.findActivePlatformRoles(tx, actor.id);
        return { user: { ...actor, platformRoles: roles.map((row) => row.role_code) }, orgScope: null };
      },
      resolveAuthorizedResources: async ({ tx }) => {
        const target = await repository.findUserIdAndPublicIdByPublicId(tx, targetUserPublicId);
        return { targetUserId: target?.id ?? null, targetUserPublicId: target?.public_id ?? null };
      },
      lockAuthorizedResources: async ({ tx, authorizedResources }) => {
        const ids = [...new Set([String(authContext.userId), ...(authorizedResources?.targetUserId ? [String(authorizedResources.targetUserId)] : [])])]
          .sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0);
        if (!authorizedResources?.targetUserId) {
          const actor = loadUser(await repository.findUserWithPublicIdById(tx, authContext.userId, { lock: 'FOR UPDATE', includeLimit: false }));
          if (!actor) return { user: null, orgScope: null, target: null };
          const actorRoles = await repository.findActivePlatformRoles(tx, actor.id, { orderBy: 'id ASC', lock: 'FOR UPDATE' });
          return { user: { ...actor, platformRoles: actorRoles.map((row) => row.role_code) }, orgScope: null, target: null };
        }
        const users = await repository.lockUsersByIds(tx, ids, { lock: 'FOR UPDATE' });
        const byId = new Map(users.map((row) => [String(row.id), row]));
        const actor = loadUser(byId.get(String(authContext.userId)));
        const target = loadUser(byId.get(String(authorizedResources.targetUserId)));
        const grantRows = await repository.lockPlatformRoleGrantsByUserIds(tx, ids);
        const actorRoles = grantRows
          .filter((row) => String(row.user_id) === String(actor?.id) && row.status === 'active')
          .map((row) => row.role_code);
        return {
          user: actor ? { ...actor, platformRoles: actorRoles } : null,
          orgScope: null,
          target: target ? {
            ...target,
            moderatorGrants: grantRows.filter((row) => String(row.user_id) === String(target.id) && row.role_code === normalizedRole),
          } : null,
        };
      },
      authzCriteria: {
        expectedTokenVersion: authContext.tokenVersion,
        requiredPlatformRoles: ['platform_admin'],
        isMutation: true,
      },
      action: async ({ tx, liveContext }) => {
        // Verify against the credential row inside the same transaction after live user/role locks.
        if (await verifyStepUp({ tx, userId: liveContext.user.id, password: stepUpPassword }) !== true) {
          throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
        }
        const target = liveContext.target;
        if (!target || target.publicId !== targetUserPublicId) throw targetNotFound();
        if (String(target.id) === String(authContext.userId)) {
          throw new AppError({ statusCode: 403, code: 'SELF_ELEVATION_FORBIDDEN', message: 'Platform Admin cannot change their own Platform Moderator grant' });
        }
        if (target.status !== 'active') throw targetNotFound();
        const active = target.moderatorGrants.find((grant) => grant.status === 'active');
        if (action === 'grant') {
          if (active) throw activeGrantConflict();
          // giving a platform role always takes two approvals, so it never happens on this route.
          throw new AppError({ statusCode: 409, code: 'APPROVAL_REQUIRED', message: 'Granting a platform role needs a role request with two approvals' });
        } else {
          if (!active) throw inactiveGrantConflict();
          await repository.revokePlatformRoleGrantById(tx, {
            grantId: active.id,
            revokedByUserId: liveContext.user.id,
          });
        }
        await repository.incrementUserTokenVersion(tx, target.id);
        await notifier.notify(tx, { event: 'PLATFORM_ROLE_REVOKED', to: target.id, actorUserId: liveContext.user.id, params: { roleCode: normalizedRole } });
        return {
          statusCode: 200,
          data: { userId: target.publicId, roleCode: 'PLATFORM_MODERATOR', status: action === 'grant' ? 'active' : 'revoked' },
          auditOverrides: {
            targetType: 'user',
            targetRef: target.publicId,
            reasonText: reason.trim(),
            metadata: { action, roleCode: 'platform_moderator' },
          },
        };
      },
      auditEvent: {
        requestId: requestId ?? null,
        actionCode: action === 'grant' ? 'PLATFORM_MODERATOR_GRANTED' : 'PLATFORM_MODERATOR_REVOKED',
        targetType: 'user',
        targetRef: targetUserPublicId,
        outcome: 'success',
        reasonText: reason.trim(),
        metadata: { action, roleCode: normalizedRole },
      },
      retrySafe: false,
    });
  }

  return Object.freeze({
    grantModerator: (input) => updateGrant({ ...input, action: 'grant', roleCode: 'PLATFORM_MODERATOR' }),
    revokeModerator: (input) => updateGrant({ ...input, action: 'revoke', roleCode: 'PLATFORM_MODERATOR' }),
  });
}
