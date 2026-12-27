import express from 'express';
import { createContentTypeGuard } from '../../http/error-handler.js';
import { createDuplicateSubmissionGuard } from '../../http/middleware/duplicate-guard.js';
import { createPersonalGrowthController } from './growth.controller.js';

const requireJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: false });
const allowEmptyJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: true });

export function createPersonalGrowthRouter({
  service,
  skillCheckService = null,
  authenticateMiddleware,
  rateLimiters,
  now = () => new Date(),
} = {}) {
  if (
    !service
    || typeof authenticateMiddleware !== 'function'
    || typeof rateLimiters?.personalGrowthIp !== 'function'
    || typeof rateLimiters?.personalGrowthUser !== 'function'
  ) {
    throw new Error('Personal Growth routes require service, authentication, and standard authenticated rate limiters');
  }
  const router = express.Router();
  const auth = authenticateMiddleware;
  const rlAuthStd = [rateLimiters.personalGrowthIp, auth, rateLimiters.personalGrowthUser];
  const once = createDuplicateSubmissionGuard();
  const controller = createPersonalGrowthController({ service, skillCheckService, now });

  router.get('/profiles/:publicUserRef', rlAuthStd, controller.getPublicProfile);
  router.get('/growth/profile', rlAuthStd, controller.getProfile);
  router.patch('/growth/profile', rlAuthStd, requireJsonBody, controller.patchProfile);

  router.get('/growth/skills', rlAuthStd, controller.listSkills);
  router.post('/growth/skills', rlAuthStd, requireJsonBody, controller.createSkill);
  router.get('/growth/skills/:skillId/evidences', rlAuthStd, controller.listSkillEvidence);
  router.patch('/growth/skills/:skillId', rlAuthStd, requireJsonBody, controller.patchSkill);
  router.delete('/growth/skills/:skillId', rlAuthStd, controller.deleteSkill);
  router.patch('/growth/skills/:userSkillId/evidences/:evidenceId', rlAuthStd, requireJsonBody, controller.updateEvidence);
  router.delete('/growth/skills/:userSkillId/evidences/:evidenceId', rlAuthStd, controller.deleteEvidence);
  router.post('/growth/skills/:userSkillId/evidences/:evidenceId/share', rlAuthStd, requireJsonBody, controller.shareEvidence);
  router.delete('/growth/skills/:userSkillId/evidences/:evidenceId/share', rlAuthStd, requireJsonBody, controller.revokeEvidenceShare);
  // Personal growth uses standard authenticated rate limit (120/15m user, 300/15m IP), NOT direct-assignment limit Direct Assignment thresholds.
  router.get('/orgs/:orgId/evidence-reviews', rlAuthStd, controller.listEvidenceReviewQueue);
  router.post('/orgs/:orgId/evidence-reviews/:evidenceId/decision', rlAuthStd, requireJsonBody, controller.decideEvidenceReview);

  if (skillCheckService) {
    router.get('/growth/skill-checks/:skillId', rlAuthStd, controller.getSkillCheck);
    router.post('/growth/skill-checks/:checkId/attempts', rlAuthStd, requireJsonBody, controller.submitSkillCheckAttempt);
  }

  router.get('/growth/career-goals', rlAuthStd, controller.listGoals);
  router.post('/growth/career-goals', rlAuthStd, requireJsonBody, once, controller.createGoal);
  router.patch('/growth/career-goals/:goalId', rlAuthStd, requireJsonBody, controller.patchGoal);
  router.delete('/growth/career-goals/:goalId', rlAuthStd, controller.deleteGoal);
  router.get('/growth/gap-analysis', rlAuthStd, controller.getGapAnalysis);
  router.post('/growth/gap-analysis/ai-explain', rlAuthStd, allowEmptyJsonBody, controller.explainGapWithAi);

  router.get('/growth/roadmaps', rlAuthStd, controller.listRoadmaps);
  router.post('/growth/roadmaps', rlAuthStd, requireJsonBody, once, controller.createRoadmap);
  router.patch('/growth/roadmaps/:roadmapId', rlAuthStd, requireJsonBody, controller.patchRoadmap);
  router.delete('/growth/roadmaps/:roadmapId', rlAuthStd, controller.deleteRoadmap);
  router.get('/growth/roadmaps/:roadmapId/items', rlAuthStd, controller.listRoadmapItems);
  router.post('/growth/roadmaps/:roadmapId/items', rlAuthStd, requireJsonBody, once, controller.createRoadmapItem);
  router.put('/growth/roadmaps/:roadmapId/items/order', rlAuthStd, requireJsonBody, controller.reorderRoadmapItems);
  router.patch('/growth/roadmaps/:roadmapId/items/:itemId', rlAuthStd, requireJsonBody, controller.patchRoadmapItem);
  router.delete('/growth/roadmaps/:roadmapId/items/:itemId', rlAuthStd, controller.deleteRoadmapItem);

  router.get('/growth/journals', rlAuthStd, controller.listJournals);
  router.post('/growth/journals', rlAuthStd, requireJsonBody, once, controller.createJournal);
  router.patch('/growth/journals/:journalId', rlAuthStd, requireJsonBody, controller.patchJournal);
  router.delete('/growth/journals/:journalId', rlAuthStd, controller.deleteJournal);
  router.post('/growth/journals/:journalId/consents', rlAuthStd, requireJsonBody, controller.grantJournalConsent);
  router.get('/growth/journals/:journalId/consents', rlAuthStd, controller.listJournalConsents);
  router.post('/growth/consents/:consentId/revoke', rlAuthStd, allowEmptyJsonBody, controller.revokeJournalConsent);
  router.get('/orgs/:orgId/shared-journals', rlAuthStd, controller.listSharedJournals);
  router.get('/orgs/:orgId/shared-journals/:journalId', rlAuthStd, controller.getSharedJournal);

  return router;
}
