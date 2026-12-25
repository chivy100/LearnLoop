import express from 'express';
import {
  AppError,
  jsonParseErrorMapper,
  requireJsonContentType,
  sendSuccess,
} from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIRECT_ASSIGNMENT_IP_LIMITED = Symbol.for('learnloop.org-assignment.ip-limited');

/** Mount before the global JSON parser so every POST attempt is counted before parsing/auth. */
export function createOrgAssignmentIpPreParserMiddleware({ rateLimiters } = {}) {
  if (typeof rateLimiters?.directAssignmentIpLimiter !== 'function') {
    throw new Error('Org Direct Assignment requires the approved RL-7 IP limiter');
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
 * RL-7 middleware is mandatory and injected; no unapproved numeric threshold is selected here.
 */
export function createOrgAssignmentRouter({
  orgAssignmentService,
  authenticateMiddleware,
  rateLimiters,
  jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES,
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
    throw new Error('Org Direct Assignment requires both approved RL-7 IP and authorized-organization limiters');
  }

  const router = express.Router();
  router.get(
    '/:orgId/members',
    authenticateMiddleware,
    (req, _res, next) => {
      const organizationPublicId = req.params?.orgId;
      if (typeof organizationPublicId !== 'string' || !UUID_PATTERN.test(organizationPublicId)) return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      const extra = Object.keys(req.query).some((key) => !['limit', 'offset', 'q', 'sortBy', 'sortOrder', 'roleCounts'].includes(key));
      const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
      if (extra || ![20, 100].includes(limit) || !Number.isInteger(offset) || offset < 0 || offset > 1_000_000) return next(new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Organization member query is invalid' }));
      const { q, sortBy, sortOrder } = req.query;
      req.memberListQuery = { limit, offset, ...(q || sortBy || sortOrder ? { query: req.query } : {}), ...(req.query.roleCounts === '1' ? { includeRoleCounts: true } : {}) };
      return next();
    },
    async (req, res) => {
      const result = await orgAssignmentService.listMembers({ authContext: req.auth, organizationPublicId: req.params.orgId, ...req.memberListQuery });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, meta: result.roleCounts ? { roleCounts: result.roleCounts } : undefined, requestId: req.requestId, now });
    },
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
    (req, _res, next) => {
      const organizationPublicId = req.params?.orgId;
      if (typeof organizationPublicId !== 'string' || !UUID_PATTERN.test(organizationPublicId)) {
        return next(new AppError({
          statusCode: 404,
          code: 'RESOURCE_NOT_FOUND',
          message: 'Organization resource not found',
        }));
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
    rateLimiters.directAssignmentOrgLimiter,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    async (req, res) => {
      const organizationPublicId = req.params?.orgId;
      const result = await orgAssignmentService.assignMember({
        authContext: req.auth,
        organizationPublicId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  );
  router.patch(
    '/:orgId/members/:membershipId/roles',
    authenticateMiddleware,
    (req, _res, next) => {
      if (typeof req.params?.orgId !== 'string' || !UUID_PATTERN.test(req.params.orgId)) return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      if (!/^[1-9]\d{0,19}$/u.test(String(req.params?.membershipId))) return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization member resource not found' }));
      return next();
    },
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    async (req, res) => {
      const result = await orgAssignmentService.updateMemberRoles({ authContext: req.auth, organizationPublicId: req.params.orgId, membershipId: req.params.membershipId, payload: req.body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },
  );
  const orgAndMember = (req, _res, next) => {
    if (typeof req.params?.orgId !== 'string' || !UUID_PATTERN.test(req.params.orgId)) return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
    return next();
  };
  const jsonBody = [requireJsonContentType, express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper];
  router.post('/:orgId/members/me/leave', authenticateMiddleware, orgAndMember, ...jsonBody, async (req, res) => {
    const result = await orgAssignmentService.leaveOrganization({ authContext: req.auth, organizationPublicId: req.params.orgId, payload: req.body, requestId: req.requestId });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });
  for (const [path, share] of [['/:orgId/members/:membershipId/shares', true], ['/:orgId/members/:membershipId/shares/revoke', false]]) {
    router.post(path, authenticateMiddleware, orgAndMember, ...jsonBody, async (req, res) => {
      const result = await orgAssignmentService.setShare({ authContext: req.auth, organizationPublicId: req.params.orgId, membershipId: req.params.membershipId, payload: req.body, requestId: req.requestId, share });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    });
  }
  router.delete(
    '/:orgId/members/:membershipId',
    authenticateMiddleware,
    (req, _res, next) => {
      const organizationPublicId = req.params?.orgId;
      if (typeof organizationPublicId !== 'string' || !UUID_PATTERN.test(organizationPublicId)) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      }
      if (!/^[1-9]\d{0,19}$/u.test(String(req.params?.membershipId))) {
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
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    async (req, res) => {
      const result = await orgAssignmentService.revokeMember({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        membershipId: req.params.membershipId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },
  );
  return router;
}
