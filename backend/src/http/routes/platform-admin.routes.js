import express from 'express';
import { z } from 'zod';
import {
  AppError,
  jsonParseErrorMapper,
  requireJsonContentType,
  sendSuccess,
} from '../error-envelope.js';
import { normalizeExpressMatchPath } from '../middleware/cookie-csrf.js';
import { requireRole } from '../middleware/require-role.js';

const uuid = z.string().uuid();
const reason = z.string().trim().min(1).max(500).refine((value) => !/[\u0000-\u001F\u007F]/u.test(value));
const stepUpPassword = z.string().min(1).max(128);
const createOrgBody = z.object({ name: z.string().trim().min(1).max(200), stepUpPassword }).strict();
const orgStatusBody = z.object({ status: z.enum(['approved', 'suspended']), reason, stepUpPassword }).strict();
const orgAdminBody = z.object({ userId: uuid, stepUpPassword, replaceRoles: z.boolean().optional(), reason: reason.optional() }).strict();
const orgAdminRevokeBody = z.object({ userId: uuid, reason, stepUpPassword }).strict();
const moderatorBody = z.object({ action: z.enum(['grant', 'revoke']), roleCode: z.literal('PLATFORM_MODERATOR'), reason, stepUpPassword }).strict();
const roleRequestBody = z.object({ userId: uuid, roleCode: z.enum(['PLATFORM_ADMIN', 'PLATFORM_MODERATOR']), action: z.enum(['grant', 'revoke', 'suspend', 'resign']).default('grant'), reason, evidenceRef: z.string().trim().min(3).max(200), stepUpPassword }).strict();
const roleDecisionBody = z.object({ decision: z.enum(['approve', 'reject', 'recuse', 'cancel']), stepUpPassword }).strict();
const incidentReviewBody = z.object({ note: reason, stepUpPassword }).strict();
const communityOwnerSuccessor = z.object({
  groupPublicId: uuid,
  successorUserPublicId: uuid,
}).strict();
const accountStatusBody = z.object({
  status: z.enum(['active', 'suspended', 'disabled_pseudonymized']),
  reason,
  stepUpPassword,
  incidentRef: z.string().trim().min(3).max(100).refine((value) => !/[\u0000-\u001F\u007F]/u.test(value)).optional(),
  communityOwnerSuccessors: z.array(communityOwnerSuccessor).max(100).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.communityOwnerSuccessors !== undefined && data.status !== 'disabled_pseudonymized') {
    ctx.addIssue({
      code: 'custom',
      path: ['communityOwnerSuccessors'],
      message: 'communityOwnerSuccessors is only allowed when status is disabled_pseudonymized',
    });
    return;
  }
  if (data.communityOwnerSuccessors !== undefined) {
    const seenGroups = new Set();
    for (let index = 0; index < data.communityOwnerSuccessors.length; index += 1) {
      const normalizedGroupId = data.communityOwnerSuccessors[index].groupPublicId.toLowerCase();
      if (seenGroups.has(normalizedGroupId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['communityOwnerSuccessors', index, 'groupPublicId'],
          message: 'Duplicate groupPublicId in communityOwnerSuccessors',
        });
      } else {
        seenGroups.add(normalizedGroupId);
      }
    }
  }
});
const orgListQuery = z.object({
  search: z.string().max(200).optional().default(''),
  status: z.enum(['draft', 'approved', 'suspended']).optional().nullable(),
  sort: z.enum(['name', 'status', 'createdAt']).optional().default('name'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
}).strict();
const userListQuery = z.object({
  search: z.string().max(255).optional().default(''),
  status: z.enum(['pending_verification', 'active', 'suspended', 'disabled_pseudonymized']).optional().nullable(),
  emailVerified: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? null : value === 'true'),
  platformRole: z.enum(['learner', 'platform_moderator', 'platform_admin']).optional().nullable(),
  sort: z.enum(['displayName', 'createdAt']).optional().default('displayName'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
}).strict();
const ADMIN_IP_LIMITED = Symbol.for('learnloop.platform-admin.ip-limited');

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Validation failed for request payload', details: result.error.issues.map((issue) => ({ field: issue.path.join('.'), issue: issue.code, message: issue.message })) });
  }
  return result.data;
}

function requireUuidParam(value, resourceName) {
  if (!uuid.safeParse(value).success) {
    throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: `${resourceName} resource not found` });
  }
  return value;
}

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

  const router = express.Router();
  const parseBody = express.json({ limit: jsonBodyLimit, strict: true });
  const requirePlatformAdmin = requireRole('platform_admin');
  const requireRateLimit = (req, _res, next) => req[ADMIN_IP_LIMITED] === true
    ? next()
    : next(new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Platform Admin limiter is not installed before body parsing' }));

  router.get('/orgs', authenticateMiddleware, requirePlatformAdmin, async (req, res) => {
    const query = parse(orgListQuery, req.query);
    const result = await platformAdminReadService.listOrganizations({ authContext: req.auth, ...query });
    return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
  });
  router.get('/users', authenticateMiddleware, requirePlatformAdmin, async (req, res) => {
    const query = parse(userListQuery, req.query);
    const result = await platformAdminReadService.listUsers({ authContext: req.auth, ...query });
    return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
  });

  router.get('/orgs/:orgId/org-admins', authenticateMiddleware, requirePlatformAdmin, async (req, res) => {
    const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
    const result = await platformAdminReadService.listOrgAdmins({ authContext: req.auth, organizationPublicId });
    return sendSuccess(res, { data: result.items, requestId: req.requestId, now });
  });

  router.post('/orgs', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const body = parse(createOrgBody, req.body);
    const result = await platformOrganizationService.createDraft({ authContext: req.auth, ...body, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

  router.patch('/orgs/:orgId/status', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
    const body = parse(orgStatusBody, req.body);
    const result = await platformOrganizationService.setStatus({ authContext: req.auth, organizationPublicId, ...body, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

  router.post('/orgs/:orgId/org-admins', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
    const body = parse(orgAdminBody, req.body);
    const result = await platformOrganizationService.assignOrgAdmin({ authContext: req.auth, organizationPublicId, targetUserPublicId: body.userId, stepUpPassword: body.stepUpPassword, replaceRoles: body.replaceRoles, reason: body.reason, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

  router.post('/orgs/:orgId/org-admins/revoke', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const organizationPublicId = requireUuidParam(req.params.orgId, 'Organization');
    const body = parse(orgAdminRevokeBody, req.body);
    const result = await platformOrganizationService.revokeOrgAdmin({ authContext: req.auth, organizationPublicId, targetUserPublicId: body.userId, reason: body.reason, stepUpPassword: body.stepUpPassword, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

  if (platformGovernanceService) {
    router.get('/governance', authenticateMiddleware, requirePlatformAdmin, async (req, res) => {
      return sendSuccess(res, { data: await platformGovernanceService.overview({ authContext: req.auth }), requestId: req.requestId, now });
    });
    router.post('/security-incidents/:id/review', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
      const incidentPublicId = requireUuidParam(req.params.id, 'Incident');
      const body = parse(incidentReviewBody, req.body);
      const result = await platformGovernanceService.reviewIncident({ authContext: req.auth, incidentPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    });
    router.post('/platform-role-requests', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
      const { userId, ...body } = parse(roleRequestBody, req.body);
      const result = await platformGovernanceService.createRequest({ authContext: req.auth, targetUserPublicId: userId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    });
    router.post('/platform-role-requests/:id/decision', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
      const requestPublicId = requireUuidParam(req.params.id, 'Request');
      const body = parse(roleDecisionBody, req.body);
      const result = await platformGovernanceService.decideRequest({ authContext: req.auth, requestPublicId, ...body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    });
  }

  router.patch('/users/:userId/platform-roles', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
    const body = parse(moderatorBody, req.body);
    const method = body.action === 'grant' ? 'grantModerator' : 'revokeModerator';
    const result = await platformModeratorService[method]({ authContext: req.auth, targetUserPublicId, roleCode: body.roleCode, reason: body.reason, stepUpPassword: body.stepUpPassword, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

  router.patch('/users/:userId/status', requireRateLimit, authenticateMiddleware, requirePlatformAdmin, platformAdminActorLimiter, requireJsonContentType, parseBody, jsonParseErrorMapper, async (req, res) => {
    const targetUserPublicId = requireUuidParam(req.params.userId, 'User');
    const body = parse(accountStatusBody, req.body);
    const result = await accountLifecycleService.changeStatus({ authContext: req.auth, targetUserPublicId, ...body, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });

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
    const isApprovedMutation = (method === 'POST' && (/^\/orgs$/u.test(path) || /^\/orgs\/[^/]+\/org-admins(?:\/revoke)?$/u.test(path) || /^\/platform-role-requests(?:\/[^/]+\/decision)?$/u.test(path) || /^\/security-incidents\/[^/]+\/review$/u.test(path)))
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
export function createLivePlatformAdminActorLimiter({ coordinator, actorLimiter } = {}) {
  if (typeof coordinator?.runAuthorizedTransaction !== 'function' || typeof actorLimiter !== 'function') {
    throw new Error('Live Platform Admin limiter requires the shared authorization coordinator and actor bucket');
  }
  return async function livePlatformAdminActorLimiter(req, res, next) {
    if (!req.auth?.userId) return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' }));
    await coordinator.runAuthorizedTransaction({
      loadContext: async (tx) => {
        const [users] = await tx.execute(
          'SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1',
          [req.auth.userId],
        );
        const row = users[0];
        if (!row) return { user: null, orgScope: null };
        const [roles] = await tx.execute(
          "SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC",
          [row.id],
        );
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
