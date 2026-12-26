import express from 'express';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { validate } from '../../http/middleware/validate.js';
import {
  createContextualDismissalController,
  createOnboardingController,
} from './onboarding.controller.js';
import { onboardingRequests } from './onboarding.schemas.js';

export function createOnboardingRouter({
  onboardingService,
  authenticateMiddleware,
  jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (!onboardingService || typeof onboardingService.active !== 'function' || typeof onboardingService.updateProgress !== 'function') {
    throw new Error('createOnboardingRouter requires the onboarding service');
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('createOnboardingRouter requires authentication');
  }
  const router = express.Router();
  const controller = createOnboardingController({ onboardingService, now });

  router.get('/active', authenticateMiddleware, controller.getActive);
  router.patch(
    '/progress',
    authenticateMiddleware,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    validate({ body: onboardingRequests.progress }),
    controller.updateProgress,
  );
  return router;
}

/** Route factory for contextual hints. */
export function createOnboardingContextualDismissalRouter({
  contextualDismissalService,
  authenticateMiddleware,
  jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (!contextualDismissalService || (typeof contextualDismissalService.dismiss !== 'function' && typeof contextualDismissalService.dismissContextualHint !== 'function')) {
    throw new Error('createOnboardingContextualDismissalRouter requires the contextual dismissal service');
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('createOnboardingContextualDismissalRouter requires authenticateMiddleware');
  }
  const router = express.Router();
  const controller = createContextualDismissalController({ contextualDismissalService, now });

  router.post(
    '/contextual-dismissals',
    authenticateMiddleware,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    validate({ body: onboardingRequests.contextualDismissal }),
    controller.dismiss,
  );
  return router;
}
