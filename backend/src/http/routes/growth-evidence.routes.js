import express from 'express';
import { createContentTypeGuard, sendSuccess } from '../error-envelope.js';
import { parsePositiveId } from '../../modules/growth/evidence.schemas.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';

const requireJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: false });

/** Create the learner-owned URL evidence submission endpoint. */
export function createGrowthEvidenceRouter({
  evidenceService,
  authenticateMiddleware,
  rateLimiters,
  now = () => new Date(),
} = {}) {
  if (!evidenceService || !authenticateMiddleware || !rateLimiters?.personalGrowthIp || !rateLimiters?.personalGrowthUser) {
    throw new Error('createGrowthEvidenceRouter requires evidenceService, authentication, and Personal Growth RL-AUTH-STD rate limiters');
  }

  const router = express.Router();
  const once = createDuplicateSubmissionGuard();
  router.post(
    '/skills/:userSkillId/evidences',
    requireJsonBody,
    rateLimiters.personalGrowthIp,
    authenticateMiddleware,
    rateLimiters.personalGrowthUser,
    once,
    async (req, res) => {
      const data = await evidenceService.submit({
        authContext: req.auth,
        userSkillId: parsePositiveId(req.params.userSkillId, 'userSkillId'),
        payload: req.body,
      });
      return sendSuccess(res, {
        statusCode: 201,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );
  return router;
}
