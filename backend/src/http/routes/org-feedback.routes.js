import express from 'express';
import { AppError, jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
/**
 * Create the authenticated Org-scoped recipient-feedback submission route.
 */
export function createOrgFeedbackRouter({
  feedbackService,
  authenticateMiddleware,
  jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (!feedbackService || typeof feedbackService.submit !== 'function') {
    throw new Error('createOrgFeedbackRouter requires an org feedback service');
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('createOrgFeedbackRouter requires authenticateMiddleware');
  }
  const router = express.Router();
  const once = createDuplicateSubmissionGuard();
  router.post(
    '/:orgId/feedback',
    authenticateMiddleware,
    (req, _res, next) => {
      if (typeof req.params?.orgId !== 'string' || !UUID_PATTERN.test(req.params.orgId)) {
        return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
      }
      return next();
    },
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    once,
    async (req, res) => {
      const result = await feedbackService.submit({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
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
  return router;
}
