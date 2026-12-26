import express from 'express';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { createDuplicateSubmissionGuard } from '../../http/middleware/duplicate-guard.js';
import { AppError } from '../../shared/errors/app-error.js';
import { createOrgFeedbackController, UUID_PATTERN } from './support.controller.js';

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
  const controller = createOrgFeedbackController({ feedbackService, now });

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
    controller.submit,
  );
  return router;
}
