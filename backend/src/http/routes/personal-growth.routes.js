import express from 'express';
import { AppError, createContentTypeGuard, sendSuccess } from '../error-envelope.js';
import { parseListPagination } from '../../modules/growth/growth.pagination.js';
import { createDuplicateSubmissionGuard } from '../middleware/duplicate-guard.js';

const ID = /^[1-9]\d{0,19}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const requireJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: false });
const allowEmptyJsonBody = createContentTypeGuard({ allowedTypes: ['application/json'], allowEmptyBody: true });

function checkId(value, label = 'Growth resource') {
  if (typeof value !== 'string' || !ID.test(value)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: `${label} was not found` });
}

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
    throw new Error('Personal Growth routes require service, authentication, and RL-AUTH-STD rate limiters');
  }
  const router = express.Router();
  const auth = authenticateMiddleware;
  const rlAuthStd = [rateLimiters.personalGrowthIp, auth, rateLimiters.personalGrowthUser];
  const once = createDuplicateSubmissionGuard();
  const success = (res, req, data, statusCode = 200) => sendSuccess(res, { statusCode, data, requestId: req.requestId, now });
  const sendPaginated = (res, req, page) => sendSuccess(res, { statusCode: 200, data: page.items, pagination: page.pagination, requestId: req.requestId, now });

  router.get('/profiles/:publicUserRef', rlAuthStd, async (req, res) => success(res, req, await service.getPublicProfile({ authContext: req.auth, publicUserRef: req.params.publicUserRef })));
  router.get('/growth/profile', rlAuthStd, async (req, res) => success(res, req, await service.getProfile({ authContext: req.auth })));
  router.patch('/growth/profile', rlAuthStd, requireJsonBody, async (req, res) => success(res, req, await service.patchProfile({ authContext: req.auth, payload: req.body })));

  router.get('/growth/skills', rlAuthStd, async (req, res) => sendPaginated(res, req, await service.listSkills({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true })));
  router.post('/growth/skills', rlAuthStd, requireJsonBody, async (req, res) => success(res, req, await service.createSkill({ authContext: req.auth, payload: req.body }), 201));
  router.get('/growth/skills/:skillId/evidences', rlAuthStd, async (req, res) => { checkId(req.params.skillId, 'Skill'); return sendPaginated(res, req, await service.listSkillEvidence({ authContext: req.auth, skillId: req.params.skillId, pagination: parseListPagination(req.query), paginated: true })); });
  router.patch('/growth/skills/:skillId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.skillId, 'Skill'); return success(res, req, await service.patchSkill({ authContext: req.auth, skillId: req.params.skillId, payload: req.body })); });
  router.delete('/growth/skills/:skillId', rlAuthStd, async (req, res) => { checkId(req.params.skillId, 'Skill'); return success(res, req, await service.deleteSkill({ authContext: req.auth, skillId: req.params.skillId })); });
  router.patch('/growth/skills/:userSkillId/evidences/:evidenceId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.userSkillId, 'Skill'); checkId(req.params.evidenceId, 'Evidence'); return success(res, req, await service.updateEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body })); });
  router.delete('/growth/skills/:userSkillId/evidences/:evidenceId', rlAuthStd, async (req, res) => { checkId(req.params.userSkillId, 'Skill'); checkId(req.params.evidenceId, 'Evidence'); return success(res, req, await service.deleteEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId })); });
  router.post('/growth/skills/:userSkillId/evidences/:evidenceId/share', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.userSkillId, 'Skill'); checkId(req.params.evidenceId, 'Evidence'); return success(res, req, await service.shareEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId }), 201); });
  router.delete('/growth/skills/:userSkillId/evidences/:evidenceId/share', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.userSkillId, 'Skill'); checkId(req.params.evidenceId, 'Evidence'); return success(res, req, await service.revokeEvidenceShare({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId })); });
  // Personal growth uses RL-AUTH-STD (120/15m user, 300/15m IP), NOT RL-7 Direct Assignment thresholds.
  router.get('/orgs/:orgId/evidence-reviews', rlAuthStd, async (req, res) => { if (!UUID.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource was not found' }); return sendPaginated(res, req, await service.listEvidenceReviewQueue({ query: req.query, authContext: req.auth, organizationPublicId: req.params.orgId, pagination: parseListPagination(req.query), paginated: true })); });
  router.post('/orgs/:orgId/evidence-reviews/:evidenceId/decision', rlAuthStd, requireJsonBody, async (req, res) => { if (!UUID.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource was not found' }); checkId(req.params.evidenceId, 'Evidence'); return success(res, req, await service.decideEvidenceReview({ authContext: req.auth, organizationPublicId: req.params.orgId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId })); });

  if (skillCheckService) {
    router.get('/growth/skill-checks/:skillId', rlAuthStd, async (req, res) => {
      checkId(req.params.skillId, 'Skill');
      return success(res, req, await skillCheckService.getSkillCheck({ authContext: req.auth, userSkillId: req.params.skillId }));
    });
    router.post('/growth/skill-checks/:checkId/attempts', rlAuthStd, requireJsonBody, async (req, res) => {
      const result = await skillCheckService.submitSkillCheckAttempt({
        authContext: req.auth,
        checkCode: req.params.checkId,
        payload: req.body,
        idempotencyKey: req.get('idempotency-key'),
      });
      return success(res, req, result, result.replayed ? 200 : 201);
    });
  }

  router.get('/growth/career-goals', rlAuthStd, async (req, res) => sendPaginated(res, req, await service.listGoals({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true })));
  router.post('/growth/career-goals', rlAuthStd, requireJsonBody, once, async (req, res) => success(res, req, await service.createGoal({ authContext: req.auth, payload: req.body }), 201));
  router.patch('/growth/career-goals/:goalId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.goalId, 'Career goal'); return success(res, req, await service.patchGoal({ authContext: req.auth, goalId: req.params.goalId, payload: req.body })); });
  router.delete('/growth/career-goals/:goalId', rlAuthStd, async (req, res) => { checkId(req.params.goalId, 'Career goal'); return success(res, req, await service.deleteGoal({ authContext: req.auth, goalId: req.params.goalId }), 200); });
  router.get('/growth/gap-analysis', rlAuthStd, async (req, res) => { const goalId = req.query.goalId === undefined ? null : String(req.query.goalId); if (goalId !== null) checkId(goalId, 'Career goal'); return success(res, req, await service.getGapAnalysis({ authContext: req.auth, goalId })); });
  router.post('/growth/gap-analysis/ai-explain', rlAuthStd, allowEmptyJsonBody, async (req, res) => success(res, req, await service.explainGapWithAi({ authContext: req.auth, payload: req.body })));

  router.get('/growth/roadmaps', rlAuthStd, async (req, res) => sendPaginated(res, req, await service.listRoadmaps({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true })));
  router.post('/growth/roadmaps', rlAuthStd, requireJsonBody, once, async (req, res) => success(res, req, await service.createRoadmap({ authContext: req.auth, payload: req.body }), 201));
  router.patch('/growth/roadmaps/:roadmapId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); return success(res, req, await service.patchRoadmap({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body })); });
  router.delete('/growth/roadmaps/:roadmapId', rlAuthStd, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); return success(res, req, await service.deleteRoadmap({ authContext: req.auth, roadmapId: req.params.roadmapId })); });
  router.get('/growth/roadmaps/:roadmapId/items', rlAuthStd, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); return sendPaginated(res, req, await service.listRoadmapItems({ authContext: req.auth, roadmapId: req.params.roadmapId, pagination: parseListPagination(req.query), paginated: true })); });
  router.post('/growth/roadmaps/:roadmapId/items', rlAuthStd, requireJsonBody, once, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); return success(res, req, await service.createRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body }), 201); });
  router.put('/growth/roadmaps/:roadmapId/items/order', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); return success(res, req, await service.reorderRoadmapItems({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body })); });
  router.patch('/growth/roadmaps/:roadmapId/items/:itemId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); checkId(req.params.itemId, 'Roadmap item'); return success(res, req, await service.patchRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, itemId: req.params.itemId, payload: req.body })); });
  router.delete('/growth/roadmaps/:roadmapId/items/:itemId', rlAuthStd, async (req, res) => { checkId(req.params.roadmapId, 'Roadmap'); checkId(req.params.itemId, 'Roadmap item'); return success(res, req, await service.deleteRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, itemId: req.params.itemId })); });

  router.get('/growth/journals', rlAuthStd, async (req, res) => sendPaginated(res, req, await service.listJournals({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true })));
  router.post('/growth/journals', rlAuthStd, requireJsonBody, once, async (req, res) => success(res, req, await service.createJournal({ authContext: req.auth, payload: req.body }), 201));
  router.patch('/growth/journals/:journalId', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.journalId, 'Journal'); return success(res, req, await service.patchJournal({ authContext: req.auth, journalId: req.params.journalId, payload: req.body })); });
  router.delete('/growth/journals/:journalId', rlAuthStd, async (req, res) => { checkId(req.params.journalId, 'Journal'); return success(res, req, await service.deleteJournal({ authContext: req.auth, journalId: req.params.journalId })); });
  router.post('/growth/journals/:journalId/consents', rlAuthStd, requireJsonBody, async (req, res) => { checkId(req.params.journalId, 'Journal'); return success(res, req, await service.grantJournalConsent({ authContext: req.auth, journalId: req.params.journalId, payload: req.body, requestId: req.requestId }), 201); });
  router.get('/growth/journals/:journalId/consents', rlAuthStd, async (req, res) => { checkId(req.params.journalId, 'Journal'); return sendPaginated(res, req, await service.listJournalConsents({ authContext: req.auth, journalId: req.params.journalId, pagination: parseListPagination(req.query), paginated: true })); });
  router.post('/growth/consents/:consentId/revoke', rlAuthStd, allowEmptyJsonBody, async (req, res) => { checkId(req.params.consentId, 'Consent'); return success(res, req, await service.revokeJournalConsent({ authContext: req.auth, consentId: req.params.consentId, requestId: req.requestId })); });
  router.get('/orgs/:orgId/shared-journals/:journalId', rlAuthStd, async (req, res) => { if (!UUID.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource was not found' }); checkId(req.params.journalId, 'Journal'); return success(res, req, await service.getSharedJournal({ authContext: req.auth, organizationPublicId: req.params.orgId, journalId: req.params.journalId })); });

  return router;
}
