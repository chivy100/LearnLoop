import express from 'express';
import { createContentTypeGuard } from '../../http/error-handler.js';
import { createDuplicateSubmissionGuard } from '../../http/middleware/duplicate-guard.js';
import { createGrowthEvidenceController } from './growth.controller.js';

const requireJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: false });

/** Create the learner-owned URL evidence submission endpoint. */
export function createGrowthEvidenceRouter({
  evidenceService,
  authenticateMiddleware,
  rateLimiters,
  now = () => new Date(),
} = {}) {
  if (!evidenceService || !authenticateMiddleware || !rateLimiters?.personalGrowthIp || !rateLimiters?.personalGrowthUser) {
    throw new Error('createGrowthEvidenceRouter requires evidenceService, authentication, and Personal Growth standard authenticated rate limiters');
  }

  const router = express.Router();
  const once = createDuplicateSubmissionGuard();
  const controller = createGrowthEvidenceController({ evidenceService, now });
  router.post(
    '/skills/:userSkillId/evidences',
    requireJsonBody,
    rateLimiters.personalGrowthIp,
    authenticateMiddleware,
    rateLimiters.personalGrowthUser,
    once,
    controller.submitEvidence,
  );
  return router;
}
