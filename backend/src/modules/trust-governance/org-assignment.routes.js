import express from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { NUMERIC_ID_PATTERN, UUID_PATTERN } from './org-assignment.schemas.js';
import { createOrgAssignmentController } from './trust-governance.controller.js';

const DIRECT_ASSIGNMENT_IP_LIMITED = Symbol.for('learnloop.org-assignment.ip-limited');

/** Mount before the global JSON parser so every POST attempt is counted before parsing/auth. */
export function createOrgAssignmentIpPreParserMiddleware({ rateLimiters } = {}) {
  if (typeof rateLimiters?.directAssignmentIpLimiter !== 'function') {
    throw new Error('Org Direct Assignment requires the approved direct-assignment IP limiter');
  }
  return function orgAssignmentIpPreParser(req, res, next) {
    if (req.method !== 'POST') return next();
    return rateLimiters.directAssignmentIpLimiter(req, res, (error) => {
      if (error) return next(error);
      req[DIRECT_ASSIGNMENT_IP_LIMITED] = true;
      return next();
    });
  };
}

/**
 * Create the narrow Org Admin Direct Assignment endpoint.
 * direct-assignment limit middleware is mandatory and injected; no unapproved numeric threshold is selected here.
 */
export function createOrgAssignmentRouter({
  orgAssignmentService,
  authenticateMiddleware,
  rateLimiters,
  jsonBodyLimit = DEFAULT_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (!orgAssignmentService || typeof orgAssignmentService.assignMember !== 'function') {
    throw new Error('createOrgAssignmentRouter requires orgAssignmentService');
  }
  if (typeof orgAssignmentService.revokeMember !== 'function') {
    throw new Error('createOrgAssignmentRouter requires revokeMember');
  }
  if (typeof orgAssignmentService.listMembers !== 'function' || typeof orgAssignmentService.updateMemberRoles !== 'function') {
    throw new Error('createOrgAssignmentRouter requires member list and role update services');
  }
  if (typeof orgAssignmentService.authorizeOrgAdminForDirectAssignment !== 'function') {
    throw new Error('createOrgAssignmentRouter requires direct-assignment organization authorization');
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('createOrgAssignmentRouter requires authenticateMiddleware');
  }
  if (
    typeof rateLimiters?.directAssignmentIpLimiter !== 'function'
    || typeof rateLimiters?.directAssignmentOrgLimiter !== 'function'
  ) {
    throw new Error('Org Direct Assignment requires both approved direct-assignment IP and authorized-organization limiters');
  }

  const controller = createOrgAssignmentController({ orgAssignmentService, now });
  const router = express.Router();
  const orgAndMember = (req, _res, next) => {
    if (typeof req.params?.orgId !== 'string' || !UUID_PATTERN.test(req.params.orgId)) {
      return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
    }
    return next();
  };
  const jsonBody = [requireJsonContentType, express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper];

  router.get(
    '/:orgId/members',
    authenticateMiddleware,
    (req, _res, next) => {
      const organizationPublicId = req.params?.orgId;
      if (typeof organizationPublicId !== 'string' || !UUID_PATTERN.test(organizationPublicId)) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      }
      const extra = Object.keys(req.query).some((key) => !['limit', 'offset', 'q', 'sortBy', 'sortOrder', 'roleCounts'].includes(key));
      const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
      if (extra || ![20, 100].includes(limit) || !Number.isInteger(offset) || offset < 0 || offset > 1_000_000) {
        return next(new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Organization member query is invalid' }));
      }
      const { q, sortBy, sortOrder } = req.query;
      req.memberListQuery = {
        limit,
        offset,
        ...(q || sortBy || sortOrder ? { query: req.query } : {}),
        ...(req.query.roleCounts === '1' ? { includeRoleCounts: true } : {}),
      };
      return next();
    },
    controller.listMembers,
  );
  router.post(
    '/:orgId/members',
    (req, _res, next) => {
      if (req[DIRECT_ASSIGNMENT_IP_LIMITED] === true) return next();
      return next(new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Direct Assignment IP rate-limit middleware is not installed',
      }));
    },
    authenticateMiddleware,
    orgAndMember,
    async (req, _res, next) => {
      req.orgAssignmentAuthorization = await orgAssignmentService.authorizeOrgAdminForDirectAssignment({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
      });
      return next();
    },
    rateLimiters.directAssignmentOrgLimiter,
    ...jsonBody,
    controller.assignMember,
  );
  router.patch(
    '/:orgId/members/:membershipId/roles',
    authenticateMiddleware,
    (req, _res, next) => {
      if (typeof req.params?.orgId !== 'string' || !UUID_PATTERN.test(req.params.orgId)) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      }
      if (!NUMERIC_ID_PATTERN.test(String(req.params?.membershipId))) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization member resource not found' }));
      }
      return next();
    },
    ...jsonBody,
    controller.updateMemberRoles,
  );
  router.get('/:orgId/members/me/group-successors', authenticateMiddleware, orgAndMember, controller.listMemberGroupSuccessors);
  router.get('/:orgId/members/:membershipId/group-successors', authenticateMiddleware, orgAndMember, controller.listMemberGroupSuccessors);
  router.get('/:orgId/ownerless-groups', authenticateMiddleware, orgAndMember, controller.listOwnerlessGroups);
  router.post('/:orgId/ownerless-groups/:groupId/owner', authenticateMiddleware, orgAndMember, ...jsonBody, controller.assignGroupOwner);
  router.post('/:orgId/members/me/leave', authenticateMiddleware, orgAndMember, ...jsonBody, controller.leaveOrganization);
  for (const [path, share] of [['/:orgId/members/:membershipId/shares', true], ['/:orgId/members/:membershipId/shares/revoke', false]]) {
    router.post(path, authenticateMiddleware, orgAndMember, ...jsonBody, controller.setShare(share));
  }
  router.delete(
    '/:orgId/members/:membershipId',
    authenticateMiddleware,
    (req, _res, next) => {
      const organizationPublicId = req.params?.orgId;
      if (typeof organizationPublicId !== 'string' || !UUID_PATTERN.test(organizationPublicId)) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      }
      if (!NUMERIC_ID_PATTERN.test(String(req.params?.membershipId))) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization member resource not found' }));
      }
      return next();
    },
    async (req, _res, next) => {
      req.orgAssignmentAuthorization = await orgAssignmentService.authorizeOrgAdminForDirectAssignment({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
      });
      return next();
    },
    ...jsonBody,
    controller.revokeMember,
  );
  return router;
}
