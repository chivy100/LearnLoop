import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';
import { validatePublicTaxonomy } from '../src/api/taxonomy-contract.js';

const REVIEW_ORG_ID = '11111111-1111-4111-8111-111111111111';

function createSharedAdapterClient() {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  return axios.create({ baseURL: '/api/v1', adapter });
}

async function loginAs(client, email) {
  await client.post('/auth/login', { email, password: 'fixture-only-password' });
}

test('mock taxonomy exposes active canonical roles and passes validatePublicTaxonomy', async () => {
  const api = createSharedAdapterClient();
  const res = await api.get('/market/taxonomy');
  const roles = validatePublicTaxonomy(res.data.data);
  assert.ok(roles.length >= 2);
  assert.equal(roles[0].code, 'software-engineer');
  assert.equal(roles[0].status, 'active');
  assert.ok(res.data.data.requirements.length >= 3);
});

test('mock career goals support CRUD, single primary flag, and active role validation', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const initial = (await api.get('/growth/career-goals')).data.data;
  assert.equal(initial.length, 1);
  assert.equal(initial[0].isPrimary, true);

  await assert.rejects(
    api.post('/growth/career-goals', { canonicalRoleId: '999', isPrimary: true }),
    (err) => err.response?.status === 422,
  );

  const created = (await api.post('/growth/career-goals', {
    canonicalRoleId: '2',
    currentLevel: 'beginner',
    targetDate: '2027-09-01',
    weeklyTimeBudget: 10,
    isPrimary: true,
  })).data.data;
  assert.equal(created.roleCode, 'backend-engineer');
  assert.equal(created.isPrimary, true);

  const afterCreate = (await api.get('/growth/career-goals')).data.data;
  assert.equal(afterCreate.filter((g) => g.isPrimary).length, 1);
  assert.equal(afterCreate.find((g) => g.id === created.id).isPrimary, true);

  const patched = (await api.patch(`/growth/career-goals/${created.id}`, { status: 'paused' })).data.data;
  assert.equal(patched.status, 'paused');

  await api.delete(`/growth/career-goals/${created.id}`);
  const afterDelete = (await api.get('/growth/career-goals')).data.data;
  assert.equal(afterDelete.length, 1);
});

test('mock skills and URL-only evidences enforce safe URLs, private default, edit/delete rules, and share/resubmit', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const skills = (await api.get('/growth/skills')).data.data;
  assert.ok(skills.length >= 2);
  const jsSkill = skills.find((s) => s.skillCode === 'javascript');

  await assert.rejects(
    api.post('/growth/skills', { canonicalSkillId: '1', proficiencyLevel: 'beginner' }),
    (err) => err.response?.status === 409 && err.response.data.error.code === 'SKILL_ALREADY_EXISTS',
  );

  const newSkill = (await api.post('/growth/skills', { canonicalSkillId: '3', proficiencyLevel: 'beginner' })).data.data;
  assert.equal(newSkill.skillCode, 'nodejs');
  assert.equal(newSkill.verificationStatus, 'self_reported');

  await assert.rejects(
    api.post(`/growth/skills/${jsSkill.id}/evidences`, { title: 'Bad URL', evidenceUrl: 'javascript:alert(1)' }),
    (err) => err.response?.status === 422,
  );
  await assert.rejects(
    api.post(`/growth/skills/${jsSkill.id}/evidences`, { title: 'Cred URL', evidenceUrl: 'https://user:pass@example.test/doc' }),
    (err) => err.response?.status === 422,
  );

  const created = (await api.post(`/growth/skills/${jsSkill.id}/evidences`, {
    title: 'Sample Repo',
    evidenceType: 'github',
    evidenceUrl: 'https://github.com/example/sample-repo',
  })).data.data;
  assert.equal(created.visibility, 'private');
  assert.equal(created.reviewStatus, 'unreviewed');

  const shared = (await api.post(`/growth/skills/${jsSkill.id}/evidences/${created.id}/share`, { orgId: REVIEW_ORG_ID })).data.data;
  assert.equal(shared.visibility, 'org_reviewers');
  assert.deepEqual(shared.sharedOrganizationPublicIds, [REVIEW_ORG_ID]);

  const unshared = (await api.delete(`/growth/skills/${jsSkill.id}/evidences/${created.id}/share`, { data: { orgId: REVIEW_ORG_ID } })).data.data;
  assert.equal(unshared.visibility, 'private');
  assert.deepEqual(unshared.sharedOrganizationPublicIds, []);

  // Resubmitting needs_revision evidence resets it to unreviewed
  const evList = (await api.get(`/growth/skills/${jsSkill.id}/evidences`)).data.data;
  const revisionEv = evList.find((e) => e.reviewStatus === 'needs_revision');
  assert.ok(revisionEv);
  const resubmitted = (await api.post(`/growth/skills/${jsSkill.id}/evidences/${revisionEv.id}/share`, { orgId: REVIEW_ORG_ID })).data.data;
  assert.equal(resubmitted.reviewStatus, 'unreviewed');

  const deleted = (await api.delete(`/growth/skills/${jsSkill.id}/evidences/${created.id}`)).data.data;
  assert.equal(deleted.deleted, true);
});

test('mock skill checks enforce Idempotency-Key replay and upgrade self_reported to assessed on pass', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const loaded = (await api.get('/growth/skill-checks/us-1')).data.data;
  assert.equal(loaded.check.code, 'js-core-v1');
  assert.equal(loaded.userSkill.verificationStatus, 'self_reported');
  // Correct answer ids must never leak in GET payload
  assert.equal(Object.hasOwn(loaded.check.questions[0], 'correctOptionId'), false);

  await assert.rejects(
    api.post('/growth/skill-checks/js-core-v1/attempts', { userSkillId: 'us-1', answers: [] }),
    (err) => err.response?.status === 422,
  );
  // Mismatched checkCode vs userSkill.skillCode must fail 422
  await assert.rejects(
    api.post(
      '/growth/skill-checks/sql-core-v1/attempts',
      { userSkillId: 'us-1', answers: [] },
      { headers: { 'Idempotency-Key': 'sc-mismatch-001' } },
    ),
    (err) => err.response?.status === 422,
  );

  const answers = [
    { questionId: 'q1', optionId: 'a' },
    { questionId: 'q2', optionId: 'b' },
    { questionId: 'q3', optionId: 'a' },
  ];
  const first = await api.post(
    '/growth/skill-checks/js-core-v1/attempts',
    { userSkillId: 'us-1', answers },
    { headers: { 'Idempotency-Key': 'sc-test-001' } },
  );
  assert.equal(first.status, 201);
  assert.equal(first.data.data.replayed, false);
  assert.equal(first.data.data.attempt.scorePct, 100);
  assert.equal(first.data.data.attempt.passed, true);
  assert.equal(first.data.data.userSkill.verificationStatus, 'assessed');

  const replay = await api.post(
    '/growth/skill-checks/js-core-v1/attempts',
    { userSkillId: 'us-1', answers },
    { headers: { 'Idempotency-Key': 'sc-test-001' } },
  );
  assert.equal(replay.status, 200);
  assert.equal(replay.data.data.replayed, true);
  assert.equal(replay.data.data.attempt.id, first.data.data.attempt.id);
});

test('mock gap analysis returns deterministic non-AI breakdown for primary goal', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const gap = (await api.get('/growth/gap-analysis')).data.data;
  assert.equal(gap.goal.roleCode, 'software-engineer');
  assert.match(gap.formula, /AI-UC-03 OFF/);
  assert.equal(gap.items.length, 3);
});

test('mock roadmaps and milestones support CRUD and deterministic reordering', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const roadmaps = (await api.get('/growth/roadmaps')).data.data;
  assert.equal(roadmaps.length, 1);
  const rmId = roadmaps[0].id;

  const items = (await api.get(`/growth/roadmaps/${rmId}/items`)).data.data;
  assert.equal(items.length, 3);
  const swapped = [items[1].id, items[0].id, items[2].id];
  const reordered = (await api.put(`/growth/roadmaps/${rmId}/items/order`, { itemIds: swapped })).data.data;
  assert.deepEqual(reordered.map((i) => i.id), swapped);

  await assert.rejects(
    api.put(`/growth/roadmaps/${rmId}/items/order`, { itemIds: [items[0].id] }),
    (err) => err.response?.status === 422,
  );

  const created = (await api.post(`/growth/roadmaps/${rmId}/items`, { title: 'New milestone', priority: 'high' })).data.data;
  assert.equal(created.status, 'not_started');
  const patched = (await api.patch(`/growth/roadmaps/${rmId}/items/${created.id}`, { status: 'completed' })).data.data;
  assert.equal(patched.status, 'completed');
  await api.delete(`/growth/roadmaps/${rmId}/items/${created.id}`);
});

test('mock private journals support CRUD and explicit consent grant/revoke', async () => {
  const api = createSharedAdapterClient();
  await loginAs(api, 'learner@example.test');

  const journals = (await api.get('/growth/journals')).data.data;
  assert.equal(journals.length, 2);

  const created = (await api.post('/growth/journals', { title: 'Tuần 3', body: 'Nội dung học tập mẫu.' })).data.data;
  const patched = (await api.patch(`/growth/journals/${created.id}`, { title: 'Tuần 3 (cập nhật)' })).data.data;
  assert.equal(patched.title, 'Tuần 3 (cập nhật)');

  const consent = (await api.post(`/growth/journals/${created.id}/consents`, {
    granteeUserId: '55555555-5555-4555-8555-555555555555',
    orgId: 'mock-org-01',
    purpose: 'Kiểm tra tiến độ',
  })).data.data;
  assert.equal(consent.status, 'active');

  const revoked = (await api.post(`/growth/consents/${consent.consentId}/revoke`)).data.data;
  assert.equal(revoked.status, 'revoked');

  await api.delete(`/growth/journals/${created.id}`);
});

test('mock evidence reviews enforce instructor/mentor RBAC, mandatory notes, anti-self-verify, and verification update', async () => {
  const api = createSharedAdapterClient();

  // Learner denied
  await loginAs(api, 'learner@example.test');
  await assert.rejects(
    api.get(`/orgs/${REVIEW_ORG_ID}/evidence-reviews`),
    (err) => err.response?.status === 403,
  );

  // Org Admin without reviewer role denied
  await loginAs(api, 'org-admin@example.test');
  await assert.rejects(
    api.get(`/orgs/${REVIEW_ORG_ID}/evidence-reviews`),
    (err) => err.response?.status === 403,
  );

  // Instructor sees learner's shared unreviewed evidence queue
  await loginAs(api, 'instructor@example.test');
  const queue = (await api.get(`/orgs/${REVIEW_ORG_ID}/evidence-reviews`)).data.data;
  assert.equal(queue.length, 2);
  const target = queue.find((item) => item.evidenceId === 'ev-1');
  assert.ok(target);

  // Reject / needs_revision without notes fails 422
  await assert.rejects(
    api.post(`/orgs/${REVIEW_ORG_ID}/evidence-reviews/${target.evidenceId}/decision`, { outcome: 'needs_revision', notes: '  ' }),
    (err) => err.response?.status === 422,
  );
  await assert.rejects(
    api.post(`/orgs/${REVIEW_ORG_ID}/evidence-reviews/${target.evidenceId}/decision`, { outcome: 'rejected', notes: null }),
    (err) => err.response?.status === 422,
  );

  // Anti-self-verify: instructor's own shared evidence is excluded and cannot be self-approved
  const ownSkill = (await api.post('/growth/skills', { canonicalSkillId: '1', proficiencyLevel: 'advanced' })).data.data;
  const ownEv = (await api.post(`/growth/skills/${ownSkill.id}/evidences`, {
    title: 'Instructor Own Work',
    evidenceUrl: 'https://github.com/example/instructor-self',
  })).data.data;
  await api.post(`/growth/skills/${ownSkill.id}/evidences/${ownEv.id}/share`, { orgId: REVIEW_ORG_ID });
  const queueWithOwn = (await api.get(`/orgs/${REVIEW_ORG_ID}/evidence-reviews`)).data.data;
  assert.equal(queueWithOwn.some((item) => item.evidenceId === ownEv.id), false);
  await assert.rejects(
    api.post(`/orgs/${REVIEW_ORG_ID}/evidence-reviews/${ownEv.id}/decision`, { outcome: 'approved', notes: 'Self' }),
    (err) => err.response?.status === 403 && err.response.data.error.code === 'SELF_REVIEW_FORBIDDEN',
  );

  // Approve learner's evidence -> removes from queue and upgrades learner skill to verified
  const decision = (await api.post(`/orgs/${REVIEW_ORG_ID}/evidence-reviews/${target.evidenceId}/decision`, {
    outcome: 'approved',
    notes: 'Minh chứng rõ ràng, đạt yêu cầu.',
  })).data.data;
  assert.equal(decision.reviewStatus, 'approved');

  // Re-deciding an already approved evidence must fail 409
  await assert.rejects(
    api.post(`/orgs/${REVIEW_ORG_ID}/evidence-reviews/${target.evidenceId}/decision`, {
      outcome: 'rejected',
      notes: 'Should not overwrite approved decision.',
    }),
    (err) => err.response?.status === 409 && err.response.data.error.code === 'INVALID_STATE_TRANSITION',
  );

  const remaining = (await api.get(`/orgs/${REVIEW_ORG_ID}/evidence-reviews`)).data.data;
  assert.equal(remaining.some((item) => item.evidenceId === target.evidenceId), false);

  // Cross-user isolation: instructor cannot see or mutate learner's private goals/roadmaps/journals
  assert.equal((await api.get('/growth/career-goals')).data.data.length, 0);
  assert.equal((await api.get('/growth/roadmaps')).data.data.length, 0);
  assert.equal((await api.get('/growth/journals')).data.data.length, 0);
  await assert.rejects(
    api.get('/growth/journals/101/consents'),
    (err) => err.response?.status === 404,
  );

  await loginAs(api, 'learner@example.test');
  const learnerSkills = (await api.get('/growth/skills')).data.data;
  assert.equal(learnerSkills.find((s) => s.id === 'us-1').verificationStatus, 'verified');
});
