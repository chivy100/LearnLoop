import express from 'express';
import { AppError, jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';
import { createPulseSubmitLimiter } from '../middleware/rate-limiter.js';
import { validate } from '../middleware/validate.js';
import { learningPulseRequest } from '../../modules/support/learning-pulse.requests.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function createLearningPulseRouter({ learningPulseService, authenticateMiddleware, jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!learningPulseService || typeof learningPulseService.create !== 'function' || typeof learningPulseService.list !== 'function') {
    throw new Error('createLearningPulseRouter requires Learning Pulse service');
  }
  if (typeof authenticateMiddleware !== 'function') throw new Error('createLearningPulseRouter requires authentication');
  const router = express.Router();
  const once = createDuplicateSubmissionGuard();
  const submitLimit = createPulseSubmitLimiter({ now });

  router.get('/growth/pulses', authenticateMiddleware, async (req, res) => {
    const result = await learningPulseService.list({ authContext: req.auth, query: req.query });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });
  router.post('/growth/pulses', authenticateMiddleware, requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper, validate({ body: learningPulseRequest }), once, submitLimit, async (req, res) => {
      const result = await learningPulseService.create({ authContext: req.auth, input: req.body });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    });

  router.get('/orgs/:orgId/pulses', authenticateMiddleware, async (req, res) => {
    if (!UUID_PATTERN.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
    const result = await learningPulseService.list({ authContext: req.auth, organizationPublicId: req.params.orgId, query: req.query });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });
  router.post('/orgs/:orgId/pulses', authenticateMiddleware, (req, _res, next) => {
    if (!UUID_PATTERN.test(req.params.orgId)) return next(new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' }));
    return next();
  }, requireJsonContentType, express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper, validate({ body: learningPulseRequest }), once, submitLimit, async (req, res) => {
    const result = await learningPulseService.create({ authContext: req.auth, organizationPublicId: req.params.orgId, input: req.body });
    return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
  });
  return router;
}
