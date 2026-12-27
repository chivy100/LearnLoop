import { listOf } from './list-response.js';
const dataOf = (response) => response?.data?.data ?? response?.data ?? null;
const pageOf = (response) => ({
  items: response?.data?.data ?? response?.data ?? [],
  pagination: response?.data?.pagination ?? null,
});

export function createGrowthApi(client) {
  if (!client || ['get', 'post', 'patch', 'put', 'delete'].some((method) => typeof client[method] !== 'function')) {
    throw new TypeError('createGrowthApi requires a shared API client with get/post/patch/put/delete methods');
  }
  return Object.freeze({
    // Profile
    getProfile: async ({ signal } = {}) => dataOf(await client.get('/growth/profile', { signal })),
    patchProfile: async (payload) => dataOf(await client.patch('/growth/profile', payload)),
    getPublicProfile: async (publicUserRef, { signal } = {}) =>
      dataOf(await client.get(`/profiles/${encodeURIComponent(publicUserRef)}`, { signal })),

    // Career Goals
    listGoals: async ({ signal, params } = {}) => listOf(await client.get('/growth/career-goals', { signal, params })) || [],
    createGoal: async (payload) => dataOf(await client.post('/growth/career-goals', payload)),
    patchGoal: async (goalId, payload) =>
      dataOf(await client.patch(`/growth/career-goals/${encodeURIComponent(goalId)}`, payload)),
    deleteGoal: async (goalId) =>
      dataOf(await client.delete(`/growth/career-goals/${encodeURIComponent(goalId)}`)),

    // Skills & URL-only Evidence
    listSkills: async ({ cursor, signal, params: listParams } = {}) => {
      const params = listParams ?? (cursor ? { cursor } : undefined);
      return pageOf(await client.get('/growth/skills', { params, signal }));
    },
    createSkill: async (payload) => dataOf(await client.post('/growth/skills', payload)),
    updateSkill: async (skillId, payload) =>
      dataOf(await client.patch(`/growth/skills/${encodeURIComponent(skillId)}`, payload)),
    deleteSkill: async (skillId) => dataOf(await client.delete(`/growth/skills/${encodeURIComponent(skillId)}`)),
    listSkillEvidences: async (skillId, { signal } = {}) =>
      pageOf(await client.get(`/growth/skills/${encodeURIComponent(skillId)}/evidences`, { signal })),
    createSkillEvidence: async (skillId, payload) =>
      dataOf(await client.post(`/growth/skills/${encodeURIComponent(skillId)}/evidences`, payload)),
    patchSkillEvidence: async (skillId, evidenceId, payload) =>
      dataOf(await client.patch(
        `/growth/skills/${encodeURIComponent(skillId)}/evidences/${encodeURIComponent(evidenceId)}`,
        payload,
      )),
    deleteSkillEvidence: async (skillId, evidenceId) =>
      dataOf(await client.delete(
        `/growth/skills/${encodeURIComponent(skillId)}/evidences/${encodeURIComponent(evidenceId)}`,
      )),
    shareSkillEvidence: async (skillId, evidenceId, orgId) =>
      dataOf(await client.post(
        `/growth/skills/${encodeURIComponent(skillId)}/evidences/${encodeURIComponent(evidenceId)}/share`,
        { orgId },
      )),
    revokeSkillEvidenceShare: async (skillId, evidenceId, orgId) =>
      dataOf(await client.delete(
        `/growth/skills/${encodeURIComponent(skillId)}/evidences/${encodeURIComponent(evidenceId)}/share`,
        { data: { orgId } },
      )),

    // Deterministic Gap Analysis
    getGapAnalysis: async ({ goalId, signal } = {}) => {
      const params = goalId ? { goalId } : undefined;
      return dataOf(await client.get('/growth/gap-analysis', { params, signal }));
    },

    // Learning Roadmaps
    listRoadmaps: async ({ cursor, signal, params: listParams } = {}) => {
      const params = listParams ?? (cursor ? { cursor } : undefined);
      return pageOf(await client.get('/growth/roadmaps', { params, signal }));
    },
    createRoadmap: async (payload) => dataOf(await client.post('/growth/roadmaps', payload)),
    patchRoadmap: async (roadmapId, payload) =>
      dataOf(await client.patch(`/growth/roadmaps/${encodeURIComponent(roadmapId)}`, payload)),
    deleteRoadmap: async (roadmapId) =>
      dataOf(await client.delete(`/growth/roadmaps/${encodeURIComponent(roadmapId)}`)),
    listRoadmapItems: async (roadmapId, { signal } = {}) =>
      pageOf(await client.get(`/growth/roadmaps/${encodeURIComponent(roadmapId)}/items`, { signal })),
    createRoadmapItem: async (roadmapId, payload) =>
      dataOf(await client.post(`/growth/roadmaps/${encodeURIComponent(roadmapId)}/items`, payload)),
    patchRoadmapItem: async (roadmapId, itemId, payload) =>
      dataOf(await client.patch(
        `/growth/roadmaps/${encodeURIComponent(roadmapId)}/items/${encodeURIComponent(itemId)}`,
        payload,
      )),
    reorderRoadmapItems: async (roadmapId, itemIds) =>
      dataOf(await client.put(
        `/growth/roadmaps/${encodeURIComponent(roadmapId)}/items/order`,
        { itemIds },
      )),
    deleteRoadmapItem: async (roadmapId, itemId) =>
      dataOf(await client.delete(
        `/growth/roadmaps/${encodeURIComponent(roadmapId)}/items/${encodeURIComponent(itemId)}`,
      )),

    // Private Journals & Explicit Consent
    listJournals: async ({ signal, params } = {}) => listOf(await client.get('/growth/journals', { signal, params })) || [],
    createJournal: async (payload) => dataOf(await client.post('/growth/journals', payload)),
    patchJournal: async (journalId, payload) =>
      dataOf(await client.patch(`/growth/journals/${encodeURIComponent(journalId)}`, payload)),
    deleteJournal: async (journalId) =>
      dataOf(await client.delete(`/growth/journals/${encodeURIComponent(journalId)}`)),
    listJournalConsents: async (journalId, { signal } = {}) =>
      dataOf(await client.get(`/growth/journals/${encodeURIComponent(journalId)}/consents`, { signal })) || [],
    grantJournalConsent: async (journalId, payload) =>
      dataOf(await client.post(`/growth/journals/${encodeURIComponent(journalId)}/consents`, payload)),
    revokeJournalConsent: async (consentId) =>
      dataOf(await client.post(`/growth/consents/${encodeURIComponent(consentId)}/revoke`)),
    listSharedJournals: async (orgId, { signal, params } = {}) =>
      listOf(await client.get(`/orgs/${encodeURIComponent(orgId)}/shared-journals`, { signal, params })) || [],
    getSharedJournal: async (orgId, journalId, { signal } = {}) =>
      dataOf(await client.get(
        `/orgs/${encodeURIComponent(orgId)}/shared-journals/${encodeURIComponent(journalId)}`,
        { signal },
      )),

    // Skill Check V1
    getSkillCheck: async (skillId, { signal } = {}) =>
      dataOf(await client.get(`/growth/skill-checks/${encodeURIComponent(skillId)}`, { signal })),
    submitSkillCheckAttempt: async (checkCode, payload, { idempotencyKey } = {}) =>
      dataOf(await client.post(
        `/growth/skill-checks/${encodeURIComponent(checkCode)}/attempts`,
        payload,
        idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
      )),
  });
}
