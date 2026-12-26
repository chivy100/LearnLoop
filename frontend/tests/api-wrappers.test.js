import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { createGrowthApi } from '../src/api/growth-core.js';
import { createCommunityApi } from '../src/api/community-core.js';
import { createEvidenceReviewApi } from '../src/api/evidence-review-core.js';
import { createModerationApi } from '../src/api/moderation-core.js';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function createSpyClient(handler) {
  const calls = [];
  const record = (method) => async (url, arg2, arg3) => {
    const entry = { method, url, arg2, arg3 };
    calls.push(entry);
    return handler ? handler(entry) : { data: { data: { ok: true }, pagination: { nextCursor: null } } };
  };
  return {
    calls,
    get: record('GET'),
    post: record('POST'),
    patch: record('PATCH'),
    put: record('PUT'),
    delete: record('DELETE'),
  };
}

test('growthApi wraps all personal growth, public profile, and shared journal endpoints safely', async () => {
  const spy = createSpyClient();
  const api = createGrowthApi(spy);

  const controller = new AbortController();
  await api.getProfile({ signal: controller.signal });
  await api.patchProfile({ displayName: 'Minh' });
  await api.getPublicProfile('user/ref 1');
  await api.listGoals();
  await api.createGoal({ title: 'Backend Engineer' });
  await api.patchGoal('g/1', { status: 'active' });
  await api.deleteGoal('g/1');
  await api.listSkills({ cursor: 'c1' });
  await api.createSkill({ canonicalSkillId: '1' });
  await api.listSkillEvidences('s/1');
  await api.createSkillEvidence('s/1', { url: 'https://example.com' });
  await api.patchSkillEvidence('s/1', 'e/1', { title: 'Updated' });
  await api.deleteSkillEvidence('s/1', 'e/1');
  await api.shareSkillEvidence('s/1', 'e/1', 'org-1');
  await api.revokeSkillEvidenceShare('s/1', 'e/1', 'org-1');
  await api.getGapAnalysis({ goalId: 'g-1' });
  await api.listRoadmaps({ cursor: 'r1' });
  await api.createRoadmap({ title: 'Roadmap' });
  await api.deleteRoadmap('rm/1');
  await api.listRoadmapItems('rm/1');
  await api.createRoadmapItem('rm/1', { title: 'Item' });
  await api.patchRoadmapItem('rm/1', 'it/1', { status: 'done' });
  await api.reorderRoadmapItems('rm/1', ['a', 'b']);
  await api.deleteRoadmapItem('rm/1', 'it/1');
  await api.listJournals();
  await api.createJournal({ title: 'Note', body: 'Body' });
  await api.patchJournal('j/1', { title: 'Edit' });
  await api.deleteJournal('j/1');
  await api.listJournalConsents('j/1');
  await api.grantJournalConsent('j/1', { granteeOrganizationPublicId: 'org-1' });
  await api.revokeJournalConsent('cn/1');
  await api.getSharedJournal('org/1', 'j/2');
  await api.getSkillCheck('s/1');
  await api.submitSkillCheckAttempt('chk/1', { answers: [] }, { idempotencyKey: 'idem-123' });

  assert.equal(spy.calls.length, 34);
  assert.equal(spy.calls[0].url, '/growth/profile');
  assert.equal(spy.calls[0].arg2.signal, controller.signal);
  assert.equal(spy.calls[2].url, '/profiles/user%2Fref%201');
  assert.deepEqual(spy.calls[14].arg2, { data: { orgId: 'org-1' } });
  assert.equal(spy.calls[31].url, '/orgs/org%2F1/shared-journals/j%2F2');
  assert.equal(spy.calls[33].arg3.headers['Idempotency-Key'], 'idem-123');
});

test('communityApi wraps all group, post, comment, report, and reaction toggle calls', async () => {
  const spy = createSpyClient(({ method, url }) => {
    if (method === 'GET' && url.endsWith('/members')) {
      return { data: { data: { items: [{ publicId: 'm1' }] } } };
    }
    return { data: { data: { ok: true } } };
  });
  const api = createCommunityApi(spy);

  await api.listPublicGroups();
  await api.listMyGroups();
  await api.getGroup('grp/1');
  await api.listGroupPosts('grp/1');
  const members = await api.listGroupMembers('grp/1');
  await api.createGroup({ name: 'Study Group' });
  await api.joinGroup('grp/1');
  await api.updateGroupMemberRole('grp/1', 'mem/1', { role: 'group_moderator' });
  await api.createPost('grp/1', { title: 'Hello' });
  await api.createComment('grp/1', 'post/1', { body: 'Nice' });
  await api.submitReport({ targetType: 'post', targetId: 'post/1' });
  await api.togglePostReaction({
    groupId: 'grp/1',
    post: { id: 'post-1', viewerReaction: null },
    reactionKey: 'like',
    reactionType: 'LIKE',
    authenticated: true,
  });

  assert.deepEqual(members, [{ publicId: 'm1' }]);
  assert.equal(spy.calls[2].url, '/community/groups/grp%2F1');
  assert.equal(spy.calls[7].url, '/community/groups/grp%2F1/members/mem%2F1/role');
  assert.equal(spy.calls[11].method, 'PUT');
  assert.equal(spy.calls[11].url, '/community/groups/grp%2F1/items/post/post-1/reaction');
});

test('evidenceReviewApi and moderationApi encode scope and preserve pagination defaults', async () => {
  const spy = createSpyClient(({ url }) => {
    if (url.includes('moderation-queue')) {
      return { data: { data: [{ id: 'r1' }] } };
    }
    return { data: { data: [{ id: 'ev1' }] } };
  });

  const evidenceApi = createEvidenceReviewApi(spy);
  await evidenceApi.listEvidenceReviews('org/1');
  await evidenceApi.decideEvidenceReview('org/1', 'ev/2', { decision: 'approve' });

  const modApi = createModerationApi(spy);
  const platformQueue = await modApi.listModerationQueue({ platform: true, limit: 10, offset: 20 });
  const groupQueue = await modApi.listModerationQueue({ platform: false, groupId: 'grp/9' });
  await modApi.submitModerationAction({ platform: true, reportId: 'rep/1', payload: { action: 'dismiss' } });
  await modApi.submitModerationAction({ platform: false, groupId: 'grp/9', reportId: 'rep/2', payload: { action: 'hide' } });

  assert.equal(spy.calls[0].url, '/orgs/org%2F1/evidence-reviews');
  assert.equal(spy.calls[1].url, '/orgs/org%2F1/evidence-reviews/ev%2F2/decision');
  assert.equal(spy.calls[2].url, '/admin/moderation-queue');
  assert.deepEqual(spy.calls[2].arg2.params, { limit: '10', offset: '20' });
  assert.deepEqual(platformQueue.pagination, { limit: 10, offset: 20, hasMore: false });
  assert.equal(spy.calls[3].url, '/community/groups/grp%2F9/moderation-queue');
  assert.equal(groupQueue.items.length, 1);
  assert.equal(spy.calls[4].url, '/admin/reports/rep%2F1/action');
  assert.equal(spy.calls[5].url, '/community/groups/grp%2F9/reports/rep%2F2/action');
});

test('mock adapter emits meta.ai on AI endpoints and enforces org scoping on shared journals', async () => {
  const api = axios.create({ baseURL: '/api/v1', adapter: createMockAdapter(axios, { latencyMs: 0 }) });
  await api.post('/auth/login', { email: 'platform-admin@example.test', password: 'mock-password' });

  const aiSuggestKnown = await api.post('/admin/market/taxonomy/proposals/ai-suggest', { terms: ['js'] });
  assert.equal(aiSuggestKnown.data.data.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');
  assert.equal(aiSuggestKnown.data.meta.ai.mode, 'mock_deterministic');

  const aiSuggestUnknown = await api.post('/admin/market/taxonomy/proposals/ai-suggest', { terms: ['React'] });
  assert.equal(aiSuggestUnknown.data.data.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(aiSuggestUnknown.data.meta.ai.mode, 'mock_deterministic');
  assert.equal(aiSuggestUnknown.data.meta.ai.fallbackReason, 'NO_DETERMINISTIC_FIXTURE');

  const reports = await api.get('/market/reports', { params: { datasetType: 'synthetic' } });
  const interpreted = await api.post(`/market/reports/${reports.data.data[0].publicId}/interpret`);
  assert.equal(interpreted.data.meta.ai.mode, 'mock_deterministic');

  const profile = await api.get('/profiles/mock-member-01');
  assert.equal(typeof profile.data.data.displayName, 'string');
  assert.equal('email' in profile.data.data, false);

  const allowedJournal = await api.get('/orgs/mock-org-01/shared-journals/101');
  assert.equal(allowedJournal.data.data.organizationPublicId, 'mock-org-01');

  await assert.rejects(
    api.get('/orgs/unauthorized-org-99/shared-journals/101'),
    (error) => error.response?.status === 403 && error.response?.data?.error?.code === 'PRIVATE_JOURNAL_FORBIDDEN',
  );
});
