import express from 'express';
import { jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { parseOnboardingScopeQuery } from '../../modules/onboarding/onboarding.schemas.js';
import { validate } from '../middleware/validate.js';
import { onboardingRequests } from '../../modules/onboarding/onboarding.requests.js';

export function createOnboardingRouter({ onboardingService, authenticateMiddleware, jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!onboardingService || typeof onboardingService.active !== 'function' || typeof onboardingService.updateProgress !== 'function') throw new Error('createOnboardingRouter requires the onboarding service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('createOnboardingRouter requires authentication');
  const router = express.Router();

  router.get('/active', authenticateMiddleware, async (req, res) => {
    const scope = parseOnboardingScopeQuery(req.query);
    const data = await onboardingService.active({
      authContext: req.auth,
      organizationPublicId: scope.organizationPublicId,
      contextType: scope.contextType,
      groupPublicId: scope.groupPublicId,
      requestedRole: scope.requestedRole,
    });
    return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
  });
  router.patch('/progress', authenticateMiddleware, requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper, validate({ body: onboardingRequests.progress }), async (req, res) => {
      const scope = parseOnboardingScopeQuery(req.query);
      const data = await onboardingService.updateProgress({
        authContext: req.auth,
        organizationPublicId: scope.organizationPublicId,
        contextType: scope.contextType,
        groupPublicId: scope.groupPublicId,
        requestedRole: scope.requestedRole,
        payload: req.body,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    });
  return router;
}
