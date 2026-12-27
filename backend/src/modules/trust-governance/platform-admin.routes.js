import express from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { normalizeExpressMatchPath } from '../../http/middleware/cookie-csrf.js';
import { requireRole } from '../../http/middleware/require-role.js';
import { createPlatformAdminController } from './trust-governance.controller.js';
import { createTrustGovernanceRepository } from './trust-governance.repository.js';

const ADMIN_IP_LIMITED = Symbol.for('learnloop.platform-admin.ip-limited');

/**
 * Platform Admin routes require separate peer-IP and post-authorization actor buckets.
 */
export function createPlatformAdminRouter({
  platformModeratorService,
  platformOrganizationService,
  platformGovernanceService = null,
  accountLifecycleService,
  platformAdminReadService,
  authenticateMiddleware,
  platformAdminIpLimiter,
  platformAdminActorLimiter,
  jsonBodyLimit,
  now = () => new Date(),
} = {}) {
  if (!platformModeratorService || typeof platformModeratorService.grantModerator !== 'function' || typeof platformModeratorService.revokeModerator !== 'function') throw new Error('Platform Admin router requires moderator service');
  if (!platformOrganizationService || typeof platformOrganizationService.createDraft !== 'function' || typeof platformOrganizationService.setStatus !== 'function' || typeof platformOrganizationService.assignOrgAdmin !== 'function') throw new Error('Platform Admin router requires organization service');
  if (!accountLifecycleService || typeof accountLifecycleService.changeStatus !== 'function') throw new Error('Platform Admin router requires account lifecycle service');
  if (typeof platformAdminReadService?.listOrganizations !== 'function' || typeof platformAdminReadService?.listUsers !== 'function') throw new Error('Platform Admin router requires the approved read service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('Platform Admin router requires authentication');
  if (typeof platformAdminIpLimiter !== 'function' || typeof platformAdminActorLimiter !== 'function') throw new Error('Platform Admin routes require approved IP and actor limiters');

  const controller = createPlatformAdminController({
    platformModeratorService,
    platformOrganizationService,
    platformGovernanceService,
    accountLifecycleService,
    platformAdminReadService,
    now,
  });
  const router = express.Router();
  const parseBody = express.json({ limit: jsonBodyLimit, strict: true });
  const requirePlatformAdmin = requireRole('platform_admin');
  const requireRateLimit = (req, _res, next) => req[ADMIN_IP_LIMITED] === true
    ? next()
    : next(new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Platform Admin limiter is not installed before body parsing' }));

  router.get('/orgs', authenticateMiddleware, requirePlatformAdmin, controller.listOrganizations);
  router.get('/users', authenticateMiddleware, requirePlatformAdmin, controller.listUsers);
  router.get('/users/:userId/closure-successors', authenticateMiddleware, requirePlatformAdmin, controller.listClosureSuccessors);
  router.get('/users/:userId/closure-preview', authenticateMiddleware, requirePlatformAdmin, controller.previewAccountClosure);
  router.get('/orgs/:orgId/org-admins', authenticateMiddleware, requirePlatformAdmin, controller.listOrgAdmins);

  router.post('/orgs', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.createDraftOrganization);
  router.patch('/orgs/:orgId/status', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.setOrganizationStatus);
  router.post('/orgs/:orgId/org-admins', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.assignOrgAdmin);
  router.post('/orgs/:orgId/org-admins/revoke', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.revokeOrgAdmin);

  if (platformGovernanceService) {
    router.get('/governance', authenticateMiddleware, requirePlatformAdmin, controller.getGovernanceOverview);
    router.post('/security-incidents/:id/review', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.reviewSecurityIncident);
    router.post('/platform-role-requests', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.createPlatformRoleRequest);
    router.post('/platform-role-requests/:id/decision', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.decidePlatformRoleRequest);
  }

  router.patch('/users/:userId/platform-roles', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.updateModeratorRole);
  router.post('/users/:userId/closure-requests', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.requestAccountClosure);
  router.post('/account-closure-requests/:id/decision', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.decideAccountClosure);
  router.patch('/users/:userId/status', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, controller.updateAccountStatus);

  return router;
}

export function createPlatformAdminIpPreParserMiddleware({ platformAdminIpLimiter } = {}) {
  if (typeof platformAdminIpLimiter !== 'function') throw new Error('Platform Admin pre-parser requires an approved IP limiter');
  return function platformAdminIpPreParser(req, res, next) {
    let path;
    try {
      path = normalizeExpressMatchPath(req.path);
    } catch (error) {
      return next(error);
    }
    const method = (req.method || 'GET').toUpperCase();
    const isApprovedMutation = (method === 'POST' && (/^\/orgs$/u.test(path) || /^\/orgs\/[^/]+\/org-admins(?:\/revoke)?$/u.test(path) || /^\/platform-role-requests(?:\/[^/]+\/decision)?$/u.test(path) || /^\/users\/[^/]+\/closure-requests$/u.test(path) || /^\/account-closure-requests\/[^/]+\/decision$/u.test(path) || /^\/security-incidents\/[^/]+\/review$/u.test(path)))
      || (method === 'PATCH' && (/^\/orgs\/[^/]+\/status$/u.test(path) || /^\/users\/[^/]+\/(?:platform-roles|status)$/u.test(path)));
    if (!isApprovedMutation) return next();
    return platformAdminIpLimiter(req, res, (error) => {
      if (error) return next(error);
      req[ADMIN_IP_LIMITED] = true;
      return next();
    });
  };
}

/** Rechecks live account state and Platform Admin role before consuming the actor bucket. */
export function createLivePlatformAdminActorLimiter({
  coordinator,
  actorLimiter,
  repository = createTrustGovernanceRepository(),
} = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function' || typeof actorLimiter !== 'function') {
    throw new Error('Live Platform Admin limiter requires the shared authorization coordinator and actor bucket');
  }
  return async function livePlatformAdminActorLimiter(req, res, next) {
    if (!req.auth?.userId) return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' }));
    await coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const row = await repository.findUserAuthById(tx, req.auth.userId);
        if (!row) return { user: null, orgScope: null };
        const roles = await repository.findActivePlatformRoles(tx, row.id);
        return {
          user: { id: row.id, status: row.status, tokenVersion: row.token_version, platformRoles: roles.map((role) => role.role_code) },
          orgScope: null,
        };
      },
      authzCriteria: { expectedTokenVersion: req.auth.tokenVersion, requiredPlatformRoles: ['platform_admin'], isMutation: true },
      action: async () => null,
    });
    return actorLimiter(req, res, next);
  };
}
