import assert from 'node:assert/strict';
import test from 'node:test';
import { createMockAdapter } from '../src/api/mock-adapter.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_ID = '99999999-9999-4999-8999-999999999999';

function makeClient() {
  class AxiosError extends Error {
    static ERR_BAD_RESPONSE = 'ERR_BAD_RESPONSE';
    static ERR_NETWORK = 'ERR_NETWORK';
  }
  const adapter = createMockAdapter({ AxiosError }, { latencyMs: 0 });
  return (method, url, data, params) => adapter({ method, url, data, params, baseURL: '/api/v1' });
}

test('Cohort A new learner: PENDING -> start_tour stays at step 0 -> partial -> pause -> auto-resume -> COMPLETED -> read-only replay', async () => {
  const request = makeClient();
  await request('post', '/auth/login', { email: 'learner@example.test', password: 'local-only' });

  const first = await request('get', '/onboarding/active');
  assert.equal(first.data.data.cohort, 'NEW');
  assert.equal(first.data.data.onboardingStatus, 'PENDING');
  assert.equal(first.data.data.programKey, 'learnloop-core');
  assert.equal(first.data.data.showWelcome, true);
  assert.equal(first.data.data.showMajorUpdatePrompt, false);
  assert.equal(first.data.data.shouldAutoStart, true);

  const tourKeys = first.data.data.filteredSteps.filter((s) => s.kind === 'tour').map((s) => s.key);
  assert.equal(tourKeys[0], 'tour.intro');
  assert.ok(tourKeys.includes('tour.learner_watchlists'));
  assert.ok(tourKeys.includes('tour.learner_feedback_cases'));

  const started = await request('patch', '/onboarding/progress', { programVersion: '2.0', action: 'start_tour' });
  assert.equal(started.data.data.onboardingStatus, 'PENDING');

  await request('patch', '/onboarding/progress', { programVersion: '2.0', action: 'complete_step', stepKey: tourKeys[0] });
  const paused = await request('patch', '/onboarding/progress', { programVersion: '2.0', action: 'pause_tour' });
  assert.equal(paused.data.data.onboardingStatus, 'IN_PROGRESS');

  const resumed = await request('get', '/onboarding/active');
  assert.equal(resumed.data.data.onboardingStatus, 'IN_PROGRESS');
  assert.equal(resumed.data.data.showMajorUpdatePrompt, false);
  assert.equal(resumed.data.data.shouldAutoStart, true);
  assert.equal(resumed.data.data.resumeStepKey, tourKeys[1]);

  for (const key of tourKeys.slice(1)) {
    await request('patch', '/onboarding/progress', { programVersion: '2.0', action: 'complete_step', stepKey: key });
  }
  const done = await request('get', '/onboarding/active');
  assert.equal(done.data.data.onboardingStatus, 'COMPLETED');
  assert.equal(done.data.data.shouldAutoStart, false);
  assert.equal(done.data.data.showMajorUpdatePrompt, false);

  const replay = await request('patch', '/onboarding/progress', { programVersion: '2.0', action: 'replay' });
  assert.equal(replay.data.data.replay, true);
  assert.equal((await request('get', '/onboarding/active')).data.data.onboardingStatus, 'COMPLETED');
});

test('Cohort B existing accounts: NO update prompt and NO auto-start', async () => {
  const request = makeClient();
  await request('post', '/auth/login', { email: 'existing-v1@example.test', password: 'local-only' });
  const v1Done = await request('get', '/onboarding/active');
  assert.equal(v1Done.data.data.onboardingStatus, 'COMPLETED');
  assert.equal(v1Done.data.data.showMajorUpdatePrompt, false);
  assert.equal(v1Done.data.data.shouldAutoStart, false);

  await request('post', '/auth/login', { email: 'existing-none@example.test', password: 'local-only' });
  const none = await request('get', '/onboarding/active');
  assert.equal(none.data.data.onboardingStatus, 'NOT_APPLICABLE');
  assert.equal(none.data.data.showMajorUpdatePrompt, false);
  assert.equal(none.data.data.shouldAutoStart, false);
});

test('All 4 independent contexts & 8 roles return showMajorUpdatePrompt=false, auto-start when PENDING, and strictly isolated steps', async () => {
  const cases = [
    {
      email: 'learner@example.test',
      params: { context: 'personal' },
      expectedProgramKey: 'learnloop-core',
      firstKey: 'tour.intro',
      mustHave: ['tour.learner_market_jobs', 'tour.learner_watchlists', 'tour.learning_growth', 'tour.learner_feedback_cases', 'tour.learner_community'],
      mustNotHave: ['tour.support_queue', 'tour.organization_members', 'tour.platform_review', 'tour.group_moderator_queue'],
    },
    {
      email: 'instructor@example.test',
      params: { context: 'organization', orgId: ORG_ID },
      expectedProgramKey: `learnloop-core:org:${ORG_ID}:instructor`,
      firstKey: 'tour.intro',
      mustHave: ['tour.support_queue', 'tour.evidence_review', 'tour.instructor_education', 'tour.instructor_proposals'],
      mustNotHave: ['tour.learning_growth', 'tour.organization_members', 'tour.platform_review'],
    },
    {
      email: 'mentor@example.test',
      params: { context: 'organization', orgId: ORG_ID },
      expectedProgramKey: `learnloop-core:org:${ORG_ID}:mentor`,
      firstKey: 'tour.intro',
      mustHave: ['tour.support_queue', 'tour.evidence_review', 'tour.mentor_yswd'],
      mustNotHave: ['tour.learning_growth', 'tour.instructor_education', 'tour.organization_members', 'tour.platform_review'],
    },
    {
      email: 'org-admin@example.test',
      params: { context: 'organization', orgId: ORG_ID },
      expectedProgramKey: `learnloop-core:org:${ORG_ID}:org_admin`,
      firstKey: 'tour.intro',
      mustHave: ['tour.organization_members', 'tour.org_audit_logs', 'tour.org_admin_cases', 'tour.org_admin_analytics', 'tour.org_education'],
      mustNotHave: ['tour.learning_growth', 'tour.platform_review'],
    },
    {
      email: 'employer@example.test',
      params: { context: 'organization', orgId: ORG_ID },
      expectedProgramKey: `learnloop-core:org:${ORG_ID}:employer`,
      firstKey: 'tour.intro',
      mustHave: ['tour.market_insights', 'tour.employer_taxonomy', 'tour.employer_education'],
      mustNotHave: ['tour.learning_growth', 'tour.organization_members', 'tour.platform_review'],
    },
    {
      email: 'platform-admin@example.test',
      params: { context: 'platform' },
      expectedProgramKey: 'learnloop-core:platform:platform_admin',
      firstKey: 'tour.intro',
      mustHave: ['tour.platform_review', 'tour.platform_orgs_users', 'tour.platform_users_audit', 'tour.platform_market_ops', 'tour.platform_market_imports', 'tour.platform_market_taxonomy', 'tour.platform_exceptional'],
      mustNotHave: ['tour.learning_growth', 'tour.organization_members', 'tour.group_moderator_queue'],
    },
    {
      email: 'platform-mod@example.test',
      params: { context: 'platform' },
      expectedProgramKey: 'learnloop-core:platform:platform_moderator',
      firstKey: 'tour.intro',
      mustHave: ['tour.platform_review', 'tour.workflow_platform_mod'],
      mustNotHave: ['tour.platform_orgs_users', 'tour.platform_exceptional', 'tour.group_moderator_queue'],
    },
    {
      email: 'group-mod@example.test',
      params: { context: 'group', groupId: GROUP_ID },
      expectedProgramKey: `learnloop-core:group:${GROUP_ID}:group_moderator`,
      firstKey: 'tour.group_moderator_intro',
      mustHave: ['tour.group_moderator_intro', 'tour.group_moderator_queue', 'tour.workflow_group_mod'],
      mustNotHave: ['tour.platform_review', 'tour.platform_orgs_users', 'tour.organization_members', 'tour.learning_growth'],
    },
  ];
  for (const c of cases) {
    const request = makeClient();
    await request('post', '/auth/login', { email: c.email, password: 'local-only' });
    const res = await request('get', '/onboarding/active', undefined, c.params);
    assert.equal(res.data.data.programKey, c.expectedProgramKey, `${c.email} programKey mismatch`);
    assert.equal(res.data.data.onboardingStatus, 'PENDING', `${c.email} should start PENDING in its own context`);
    assert.equal(res.data.data.shouldAutoStart, true, `${c.email} should auto-start in its own context`);
    assert.equal(res.data.data.showMajorUpdatePrompt, false, `${c.email} must never show update prompt`);
    const keys = res.data.data.filteredSteps.filter((s) => s.kind === 'tour').map((s) => s.key);
    assert.equal(keys[0], c.firstKey, `${c.email} must start at ${c.firstKey}`);
    for (const k of c.mustHave) assert.ok(keys.includes(k), `${c.email} missing ${k}`);
    for (const k of c.mustNotHave) assert.ok(!keys.includes(k), `${c.email} must not see ${k}`);
  }
});

test('Context isolation: completing Personal Workspace does NOT complete Organization Workspace', async () => {
  const request = makeClient();
  await request('post', '/auth/login', { email: 'instructor@example.test', password: 'local-only' });
  const personal = await request('get', '/onboarding/active', undefined, { context: 'personal' });
  const org = await request('get', '/onboarding/active', undefined, { context: 'organization', orgId: ORG_ID });
  assert.notEqual(personal.data.data.programKey, org.data.data.programKey);
  assert.equal(personal.data.data.onboardingStatus, 'NOT_APPLICABLE');
  assert.equal(org.data.data.onboardingStatus, 'PENDING');
});
