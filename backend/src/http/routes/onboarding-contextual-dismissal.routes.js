import express from 'express';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { parseOnboardingContextQuery } from '../../modules/onboarding/onboarding.schemas.js';
import { validate } from '../middleware/validate.js';
import { onboardingRequests } from '../../modules/onboarding/onboarding.requests.js';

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
  router.post(
    '/contextual-dismissals',
    authenticateMiddleware,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    validate({ body: onboardingRequests.contextualDismissal }),
    async (req, res) => {
      const organizationPublicId = parseOnboardingContextQuery(req.query.orgId);
      const data = typeof contextualDismissalService.dismissContextualHint === 'function'
        ? await contextualDismissalService.dismissContextualHint({ authContext: req.auth, organizationPublicId, payload: req.body })
        : await contextualDismissalService.dismiss({ authContext: req.auth, payload: req.body });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    },
  );
  return router;
}
