import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../http/error-handler.js';
import { parsePositiveId } from './evidence.schemas.js';
import { parseListPagination } from './growth.pagination.js';

const ID = /^[1-9]\d{0,19}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function checkId(value, label = 'Growth resource') {
  if (typeof value !== 'string' || !ID.test(value)) {
    throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: `${label} was not found` });
  }
}

function checkOrgUuid(value) {
  if (!UUID.test(value)) {
    throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource was not found' });
  }
}

export function createPersonalGrowthController({
  service,
  skillCheckService = null,
  now = () => new Date(),
} = {}) {
  const success = (res, req, data, statusCode = 200) =>
    sendSuccess(res, { statusCode, data, requestId: req.requestId, now });
  const sendPaginated = (res, req, page) =>
    sendSuccess(res, { statusCode: 200, data: page.items, pagination: page.pagination, requestId: req.requestId, now });

  return Object.freeze({
    async getPublicProfile(req, res) {
      return success(res, req, await service.getPublicProfile({ authContext: req.auth, publicUserRef: req.params.publicUserRef }));
    },
    async getProfile(req, res) {
      return success(res, req, await service.getProfile({ authContext: req.auth }));
    },
    async patchProfile(req, res) {
      return success(res, req, await service.patchProfile({ authContext: req.auth, payload: req.body }));
    },
    async listSkills(req, res) {
      return sendPaginated(res, req, await service.listSkills({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true }));
    },
    async createSkill(req, res) {
      return success(res, req, await service.createSkill({ authContext: req.auth, payload: req.body }), 201);
    },
    async listSkillEvidence(req, res) {
      checkId(req.params.skillId, 'Skill');
      return sendPaginated(res, req, await service.listSkillEvidence({ authContext: req.auth, skillId: req.params.skillId, pagination: parseListPagination(req.query), paginated: true }));
    },
    async patchSkill(req, res) {
      checkId(req.params.skillId, 'Skill');
      return success(res, req, await service.patchSkill({ authContext: req.auth, skillId: req.params.skillId, payload: req.body , requestId: req.requestId }));
    },
    async deleteSkill(req, res) {
      checkId(req.params.skillId, 'Skill');
      return success(res, req, await service.deleteSkill({ authContext: req.auth, skillId: req.params.skillId }));
    },
    async updateEvidence(req, res) {
      checkId(req.params.userSkillId, 'Skill');
      checkId(req.params.evidenceId, 'Evidence');
      return success(res, req, await service.updateEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body , requestId: req.requestId }));
    },
    async deleteEvidence(req, res) {
      checkId(req.params.userSkillId, 'Skill');
      checkId(req.params.evidenceId, 'Evidence');
      return success(res, req, await service.deleteEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId }));
    },
    async shareEvidence(req, res) {
      checkId(req.params.userSkillId, 'Skill');
      checkId(req.params.evidenceId, 'Evidence');
      return success(res, req, await service.shareEvidence({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId }), 201);
    },
    async revokeEvidenceShare(req, res) {
      checkId(req.params.userSkillId, 'Skill');
      checkId(req.params.evidenceId, 'Evidence');
      return success(res, req, await service.revokeEvidenceShare({ authContext: req.auth, userSkillId: req.params.userSkillId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId }));
    },
    async listEvidenceReviewQueue(req, res) {
      checkOrgUuid(req.params.orgId);
      return sendPaginated(res, req, await service.listEvidenceReviewQueue({ query: req.query, authContext: req.auth, organizationPublicId: req.params.orgId, pagination: parseListPagination(req.query), paginated: true }));
    },
    async decideEvidenceReview(req, res) {
      checkOrgUuid(req.params.orgId);
      checkId(req.params.evidenceId, 'Evidence');
      return success(res, req, await service.decideEvidenceReview({ authContext: req.auth, organizationPublicId: req.params.orgId, evidenceId: req.params.evidenceId, payload: req.body, requestId: req.requestId }));
    },
    async getSkillCheck(req, res) {
      checkId(req.params.skillId, 'Skill');
      return success(res, req, await skillCheckService.getSkillCheck({ authContext: req.auth, userSkillId: req.params.skillId }));
    },
    async submitSkillCheckAttempt(req, res) {
      const result = await skillCheckService.submitSkillCheckAttempt({
        authContext: req.auth,
        checkCode: req.params.checkId,
        payload: req.body,
        idempotencyKey: req.get('idempotency-key'),
      });
      return success(res, req, result, result.replayed ? 200 : 201);
    },
    async listGoals(req, res) {
      return sendPaginated(res, req, await service.listGoals({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true }));
    },
    async createGoal(req, res) {
      return success(res, req, await service.createGoal({ authContext: req.auth, payload: req.body }), 201);
    },
    async patchGoal(req, res) {
      checkId(req.params.goalId, 'Career goal');
      return success(res, req, await service.patchGoal({ authContext: req.auth, goalId: req.params.goalId, payload: req.body }));
    },
    async deleteGoal(req, res) {
      checkId(req.params.goalId, 'Career goal');
      return success(res, req, await service.deleteGoal({ authContext: req.auth, goalId: req.params.goalId }), 200);
    },
    async getGapAnalysis(req, res) {
      const goalId = req.query.goalId === undefined ? null : String(req.query.goalId);
      if (goalId !== null) checkId(goalId, 'Career goal');
      return success(res, req, await service.getGapAnalysis({ authContext: req.auth, goalId }));
    },
    async explainGapWithAi(req, res) {
      return success(res, req, await service.explainGapWithAi({ authContext: req.auth, payload: req.body }));
    },
    async listRoadmaps(req, res) {
      return sendPaginated(res, req, await service.listRoadmaps({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true }));
    },
    async createRoadmap(req, res) {
      return success(res, req, await service.createRoadmap({ authContext: req.auth, payload: req.body }), 201);
    },
    async patchRoadmap(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      return success(res, req, await service.patchRoadmap({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body }));
    },
    async deleteRoadmap(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      return success(res, req, await service.deleteRoadmap({ authContext: req.auth, roadmapId: req.params.roadmapId }));
    },
    async listRoadmapItems(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      return sendPaginated(res, req, await service.listRoadmapItems({ authContext: req.auth, roadmapId: req.params.roadmapId, pagination: parseListPagination(req.query), paginated: true }));
    },
    async createRoadmapItem(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      return success(res, req, await service.createRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body }), 201);
    },
    async reorderRoadmapItems(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      return success(res, req, await service.reorderRoadmapItems({ authContext: req.auth, roadmapId: req.params.roadmapId, payload: req.body }));
    },
    async patchRoadmapItem(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      checkId(req.params.itemId, 'Roadmap item');
      return success(res, req, await service.patchRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, itemId: req.params.itemId, payload: req.body }));
    },
    async deleteRoadmapItem(req, res) {
      checkId(req.params.roadmapId, 'Roadmap');
      checkId(req.params.itemId, 'Roadmap item');
      return success(res, req, await service.deleteRoadmapItem({ authContext: req.auth, roadmapId: req.params.roadmapId, itemId: req.params.itemId }));
    },
    async listJournals(req, res) {
      return sendPaginated(res, req, await service.listJournals({ query: req.query, authContext: req.auth, pagination: parseListPagination(req.query), paginated: true }));
    },
    async createJournal(req, res) {
      return success(res, req, await service.createJournal({ authContext: req.auth, payload: req.body }), 201);
    },
    async patchJournal(req, res) {
      checkId(req.params.journalId, 'Journal');
      return success(res, req, await service.patchJournal({ authContext: req.auth, journalId: req.params.journalId, payload: req.body }));
    },
    async deleteJournal(req, res) {
      checkId(req.params.journalId, 'Journal');
      return success(res, req, await service.deleteJournal({ authContext: req.auth, journalId: req.params.journalId }));
    },
    async grantJournalConsent(req, res) {
      checkId(req.params.journalId, 'Journal');
      return success(res, req, await service.grantJournalConsent({ authContext: req.auth, journalId: req.params.journalId, payload: req.body, requestId: req.requestId }), 201);
    },
    async listJournalConsents(req, res) {
      checkId(req.params.journalId, 'Journal');
      return sendPaginated(res, req, await service.listJournalConsents({ authContext: req.auth, journalId: req.params.journalId, pagination: parseListPagination(req.query), paginated: true }));
    },
    async revokeJournalConsent(req, res) {
      checkId(req.params.consentId, 'Consent');
      return success(res, req, await service.revokeJournalConsent({ authContext: req.auth, consentId: req.params.consentId, requestId: req.requestId }));
    },
    async listSharedJournals(req, res) {
      checkOrgUuid(req.params.orgId);
      return sendPaginated(res, req, await service.listSharedJournals({ query: req.query, authContext: req.auth, organizationPublicId: req.params.orgId, pagination: parseListPagination(req.query), paginated: true }));
    },
    async getSharedJournal(req, res) {
      checkOrgUuid(req.params.orgId);
      checkId(req.params.journalId, 'Journal');
      return success(res, req, await service.getSharedJournal({ authContext: req.auth, organizationPublicId: req.params.orgId, journalId: req.params.journalId }));
    },
  });
}

export function createGrowthEvidenceController({
  evidenceService,
  now = () => new Date(),
} = {}) {
  return Object.freeze({
    async submitEvidence(req, res) {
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
  });
}
