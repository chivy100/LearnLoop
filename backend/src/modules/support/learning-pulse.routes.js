import express from 'express';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { createDuplicateSubmissionGuard } from '../../http/middleware/duplicate-guard.js';
import { createPulseSubmitLimiter } from '../../http/middleware/rate-limiter.js';
import { validate } from '../../http/middleware/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import { learningPulseRequest } from './learning-pulse.schemas.js';
import { createLearningPulseController, UUID_PATTERN } from './support.controller.js';

export function createLearningPulseRouter({ learningPulseService, authenticateMiddleware, jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!learningPulseService || typeof learningPulseService.create !== 'function' || typeof learningPulseService.list !== 'function') {
    throw new Error('createLearningPulseRouter requires Learning Pulse service');
  }
  if (typeof authenticateMiddleware !== 'function') throw new Error('createLearningPulseRouter requires authentication');
  const router = express.Router();
  const once = createDuplicateSubmissionGuard();
  const submitLimit = createPulseSubmitLimiter({ now });
  const controller = createLearningPulseController({ learningPulseService, now });

  router.get('/growth/pulses', authenticateMiddleware, controller.listPersonal);
  router.post(
    '/growth/pulses',
    authenticateMiddleware,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    validate({ body: learningPulseRequest }),
    once,
    submitLimit,
    controller.createPersonal,
  );

  router.get('/orgs/:orgId/pulses', authenticateMiddleware, controller.listOrg);
  router.post(
    '/orgs/:orgId/pulses',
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
    validate({ body: learningPulseRequest }),
    once,
    submitLimit,
    controller.createOrg,
  );
  return router;
}
