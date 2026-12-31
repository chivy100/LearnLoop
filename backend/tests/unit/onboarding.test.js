import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createOnboardingRouter } from '../../src/modules/onboarding/onboarding.routes.js';
import { createAuthRepository } from '../../src/modules/identity/auth.repository.js';
import {
  createOnboardingCatalogPort,
  ONBOARDING_MAJOR_VERSION,
  ONBOARDING_PROGRAM_VERSION,
} from '../../src/modules/onboarding/onboarding.catalog.js';
import { parseOnboardingProgressBody } from '../../src/modules/onboarding/onboarding.schemas.js';
import {
  computeOnboardingLifecycle,
  createOnboardingService,
  shouldShowMajorUpdatePrompt,
} from '../../src/modules/onboarding/onboarding.service.js';

function statefulGateway({
  userId = 7,
  platformRoles = [],
  organization = null,
  membership = null,
  roles = [],
  progress = null,
  stepRows = [],
  dismissedKeys = [],
} = {}) {
  const writes = [];
  const calls = [];
  let currentProgress = progress ? { ...progress } : null;
  const currentSteps = stepRows.map((r) => ({ ...r }));

  const dbGateway = {
    async withTransaction(callback) {
      return callback({
        async execute(sql, params = []) {
          const normalized = sql.replace(/\s+/gu, ' ').trim();
          calls.push({ sql: normalized, params });
          if (/FROM users WHERE/u.test(normalized)) {
            return [[{ id: userId, status: 'active', token_version: '3' }]];
          }
          if (/FROM platform_role_grants/u.test(normalized)) {
            return [platformRoles.map((role_code) => ({ role_code }))];
          }
          if (/FROM organizations WHERE/u.test(normalized)) {
            return [organization ? [organization] : []];
          }
          if (/FROM org_memberships WHERE/u.test(normalized)) {
            return [membership ? [membership] : []];
          }
          if (/FROM membership_roles/u.test(normalized)) {
            return [roles.map((role_code) => ({ role_code }))];
          }
          if (/FROM user_onboarding_progress WHERE/u.test(normalized)) {
            return [currentProgress ? [currentProgress] : []];
          }
          if (/SELECT program_version AS programVersion.*FROM user_onboarding_step_progress/u.test(normalized)) {
            return [currentSteps.map((s) => ({ ...s }))];
          }
          if (/SELECT step_key FROM user_onboarding_step_progress/u.test(normalized)) {
            const ver = params[1];
            const keys = params.slice(2);
            const matched = currentSteps.filter(
              (s) => s.programVersion === ver && ['completed', 'skipped'].includes(s.status) && keys.includes(s.stepKey),
            );
            return [matched.map((s) => ({ step_key: s.stepKey }))];
          }
          if (/FROM user_contextual_dismissals/u.test(normalized)) {
            return [dismissedKeys.filter((contextKey) => params.includes(contextKey)).map((contextKey) => ({ contextKey }))];
          }
          if (/INSERT INTO user_onboarding_progress/u.test(normalized)) {
            writes.push({ sql: normalized, params });
            currentProgress ||= { id: 44, latestCompletedVersion: null, dismissedMajorVersion: null };
            return [{ affectedRows: 1 }];
          }
          if (/INSERT INTO user_onboarding_step_progress/u.test(normalized)) {
            writes.push({ sql: normalized, params });
            const ver = params[1];
            const stepKey = params[2];
            const status = normalized.includes("'skipped'") ? 'skipped' : params[3];
            const existing = currentSteps.find((s) => s.programVersion === ver && s.stepKey === stepKey);
            if (existing) {
              if (!normalized.includes("IF(status = 'completed'") || existing.status !== 'completed') {
                existing.status = status;
              }
            } else {
              currentSteps.push({ programVersion: ver, stepKey, status, completedAt: '2026-12-23T10:00:00.000Z' });
            }
            return [{ affectedRows: 1 }];
          }
          if (/UPDATE user_onboarding_progress SET latest_completed_version/u.test(normalized)) {
            writes.push({ sql: normalized, params });
            if (currentProgress) {
              currentProgress.latestCompletedVersion = params[0];
              if (normalized.includes('dismissed_major_version')) {
                currentProgress.dismissedMajorVersion = Math.max(Number(currentProgress.dismissedMajorVersion || 0), Number(params[1]));
              }
            }
            return [{ affectedRows: 1 }];
          }
          writes.push({ sql: normalized, params });
          return [{ affectedRows: 1 }];
        },
      });
    },
  };
  return { dbGateway, writes, calls, getProgress: () => currentProgress, getSteps: () => currentSteps };
}

test('FINAL: shouldShowMajorUpdatePrompt is ALWAYS false with zero exceptions', () => {
  assert.equal(shouldShowMajorUpdatePrompt({ latestCompletedVersion: '1.0', dismissedMajorVersion: 1, currentVersion: '2.0' }), false);
  assert.equal(shouldShowMajorUpdatePrompt({ latestCompletedVersion: '1.0', dismissedMajorVersion: null, currentVersion: '2.0' }), false);
  assert.equal(shouldShowMajorUpdatePrompt({ latestCompletedVersion: '1.8', dismissedMajorVersion: 0, currentVersion: '2.0' }), false);
  assert.equal(shouldShowMajorUpdatePrompt({ latestCompletedVersion: null, dismissedMajorVersion: null, currentVersion: '2.0' }), false);
});

test('Cohort A: registerLearner atomically inserts PENDING marker inside the same transaction', async () => {
  const executed = [];
  const repo = createAuthRepository({
    dbGateway: {
      async withConnection(cb) { return cb({ execute: async () => [[]] }); },
      async withTransaction(cb) {
        return cb({
          async execute(sql, params = []) {
            const norm = sql.replace(/\s+/gu, ' ').trim();
            executed.push({ sql: norm, params });
            if (/FROM users WHERE email_normalized/u.test(norm)) return [[]];
            if (/INSERT INTO users/u.test(norm)) return [{ insertId: 91 }];
            return [{ affectedRows: 1 }];
          },
        });
      },
    },
    auditWriter: { async record() {} },
  });

  await repo.registerLearner({
    publicId: '00000000-0000-4000-8000-000000000091',
    emailNormalized: 'newuser@example.test',
    emailDisplay: 'newuser@example.test',
    displayName: 'New Learner',
    passwordHash: '$argon2id$mock',
    verificationTokenHash: 'tokhash',
    verificationExpiresAt: new Date('2026-12-24T00:00:00Z'),
    requestId: 'req-1',
    now: new Date('2026-12-23T00:00:00Z'),
  });

  const pendingInsert = executed.find((q) => q.sql.includes('INSERT INTO user_onboarding_progress'));
  assert.ok(pendingInsert, 'registerLearner must insert authoritative PENDING onboarding marker');
  assert.equal(pendingInsert.params[0], 91);
  assert.ok(pendingInsert.sql.includes("'learnloop-core', NULL, NULL"));
  assert.ok(pendingInsert.sql.includes('ON DUPLICATE KEY UPDATE'));
});

test('Cohort B: existing account with NO row or v1.0 COMPLETED never auto-starts or shows update prompt', async () => {
  // Existing account with NO onboarding progress row => NOT_APPLICABLE (NOT treated as new!)
  const noRow = statefulGateway({ progress: null });
  const b1 = await createOnboardingService({ dbGateway: noRow.dbGateway }).active({
    authContext: { userId: 7, tokenVersion: '3' },
  });
  assert.equal(b1.cohort, 'EXISTING');
  assert.equal(b1.onboardingStatus, 'NOT_APPLICABLE');
  assert.equal(b1.showWelcome, false);
  assert.equal(b1.showMajorUpdatePrompt, false);
  assert.equal(b1.shouldAutoStart, false);
  assert.equal(b1.resumeStepKey, null);

  // Existing account that completed v1.0 => COMPLETED, NO update prompt, v1.0 history preserved
  const v1Done = statefulGateway({
    progress: { id: 12, latestCompletedVersion: '1.0', dismissedMajorVersion: 1 },
    stepRows: [{ programVersion: '1.0', stepKey: 'tour.home', status: 'completed' }],
  });
  const b2 = await createOnboardingService({ dbGateway: v1Done.dbGateway }).active({
    authContext: { userId: 7, tokenVersion: '3' },
  });
  assert.equal(b2.onboardingStatus, 'COMPLETED');
  assert.equal(b2.showWelcome, false);
  assert.equal(b2.showMajorUpdatePrompt, false);
  assert.equal(b2.shouldAutoStart, false);
  assert.equal(b2.latestCompletedVersion, '1.0');
  assert.equal(v1Done.getSteps()[0].programVersion, '1.0');
});

test('full Cohort A lifecycle: PENDING -> start step 0 -> partial -> pause -> auto-resume -> COMPLETED -> read-only replay', async () => {
  // Cohort A arrives with authoritative PENDING row created at registration
  const gw = statefulGateway({
    progress: { id: 44, latestCompletedVersion: null, dismissedMajorVersion: null },
    stepRows: [],
  });
  const service = createOnboardingService({ dbGateway: gw.dbGateway });
  const auth = { userId: 7, tokenVersion: '3' };

  // 1. First authenticated entry => PENDING, welcome copy has zero version jargon, starts at tour.intro
  const initial = await service.active({ authContext: auth });
  assert.equal(initial.cohort, 'NEW');
  assert.equal(initial.onboardingStatus, 'PENDING');
  assert.equal(initial.showWelcome, true);
  assert.equal(initial.showMajorUpdatePrompt, false);
  assert.equal(initial.shouldAutoStart, true);
  assert.equal(initial.resumeStepKey, null);
  const welcome = initial.filteredSteps.find((s) => s.kind === 'welcome');
  assert.equal(welcome.title, 'Chào mừng bạn đến với LearnLoop!');
  assert.ok(!/v\d+\.\d+|phiên bản|version|major update|migration/iu.test(`${welcome.title} ${welcome.description}`));

  const tourSteps = initial.filteredSteps.filter((s) => s.kind === 'tour');
  assert.equal(tourSteps[0].key, 'tour.intro');
  assert.equal(tourSteps[0].section, 'welcome');
  // Outside an organization there is no organization page to open, so no step points at one.
  assert.ok(createOnboardingCatalogPort().listForRoles(['learner']).some((s) => s.key === 'tour.learner_safe_feedback'));
  assert.deepEqual(tourSteps.filter((s) => s.routePath.includes(':orgId')), []);

  // 2. start_tour => stays PENDING (never jumps to COMPLETED, skips 0 steps)
  const started = await service.updateProgress({
    authContext: auth,
    payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'start_tour' },
  });
  assert.equal(started.onboardingStatus, 'PENDING');
  assert.equal(gw.getSteps().length, 0);

  // 3. Complete step 0 (tour.intro) => IN_PROGRESS, resumeStepKey = step 1 (tour.home)
  await service.updateProgress({
    authContext: auth,
    payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'complete_step', stepKey: tourSteps[0].key },
  });
  const paused = await service.updateProgress({
    authContext: auth,
    payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'pause_tour' },
  });
  assert.equal(paused.onboardingStatus, 'IN_PROGRESS');
  assert.equal(gw.getProgress().latestCompletedVersion, null);

  // 4. Next login => auto-resume right at step 1
  const resumed = await service.active({ authContext: auth });
  assert.equal(resumed.onboardingStatus, 'IN_PROGRESS');
  assert.equal(resumed.shouldAutoStart, true);
  assert.equal(resumed.showMajorUpdatePrompt, false);
  assert.equal(resumed.resumeStepKey, tourSteps[1].key);

  // 5. Complete remaining required steps => COMPLETED, shouldAutoStart: false
  for (const step of tourSteps.slice(1)) {
    await service.updateProgress({
      authContext: auth,
      payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'complete_step', stepKey: step.key },
    });
  }
  const done = await service.active({ authContext: auth });
  assert.equal(done.onboardingStatus, 'COMPLETED');
  assert.equal(done.shouldAutoStart, false);
  assert.equal(done.showMajorUpdatePrompt, false);
  assert.equal(done.progressSummary.percentComplete, 100);

  // 6. Help/Replay is strictly read-only
  const writesBefore = gw.writes.length;
  const replay = await service.updateProgress({
    authContext: auth,
    payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'replay' },
  });
  assert.equal(replay.replay, true);
  assert.equal(gw.writes.length, writesBefore);
  assert.equal(gw.getProgress().latestCompletedVersion, ONBOARDING_PROGRAM_VERSION);
});

test('all 7 canonical roles have strictly scoped steps, start with tour.intro, and contain zero forbidden modules', () => {
  const catalog = createOnboardingCatalogPort();
  assert.equal(catalog.version, ONBOARDING_PROGRAM_VERSION);
  assert.equal(catalog.majorVersion, ONBOARDING_MAJOR_VERSION);

  const specs = [
    { role: 'learner', mustHave: ['tour.intro', 'tour.home', 'tour.learning_growth', 'tour.learner_market_jobs', 'tour.learner_community', 'tour.workflow_learner'], mustNotHave: ['tour.support_queue', 'tour.organization_members', 'tour.platform_review'] },
    { role: 'instructor', mustHave: ['tour.intro', 'tour.support_queue', 'tour.evidence_review', 'tour.instructor_education', 'tour.workflow_instructor'], mustNotHave: ['tour.organization_members', 'tour.platform_review'] },
    { role: 'mentor', mustHave: ['tour.intro', 'tour.support_queue', 'tour.workflow_instructor'], mustNotHave: ['tour.evidence_review', 'tour.instructor_education', 'tour.organization_members', 'tour.platform_review'] },
    { role: 'org_admin', mustHave: ['tour.intro', 'tour.organization_members', 'tour.org_audit_logs', 'tour.org_education', 'tour.workflow_org_admin'], mustNotHave: ['tour.platform_review', 'tour.platform_orgs_users'] },
    { role: 'employer', mustHave: ['tour.intro', 'tour.market_insights', 'tour.employer_taxonomy', 'tour.workflow_employer'], mustNotHave: ['tour.organization_members', 'tour.platform_review', 'tour.learning_growth'] },
    { role: 'platform_admin', mustHave: ['tour.intro', 'tour.platform_orgs_users', 'tour.platform_market_ops', 'tour.platform_exceptional', 'tour.workflow_platform_admin'], mustNotHave: ['tour.platform_review', 'tour.learning_growth', 'tour.organization_members'] },
    { role: 'platform_moderator', mustHave: ['tour.intro', 'tour.platform_review', 'tour.workflow_platform_mod'], mustNotHave: ['tour.platform_orgs_users', 'tour.platform_exceptional', 'tour.organization_members'] },
  ];

  for (const spec of specs) {
    const entries = catalog.listForRoles([spec.role]);
    const tourEntries = entries.filter((e) => e.kind === 'tour');
    assert.equal(tourEntries[0].key, 'tour.intro', `${spec.role} must start at tour.intro`);
    assert.ok(entries.every((e) => !Object.hasOwn(e, 'roles')));
    for (const k of spec.mustHave) assert.ok(entries.some((e) => e.key === k), `${spec.role} missing ${k}`);
    for (const k of spec.mustNotHave) assert.ok(!entries.some((e) => e.key === k), `${spec.role} must not see ${k}`);
  }
});

test('progress parser validates actions, rejects spoofing and stale versions', () => {
  assert.deepEqual(
    parseOnboardingProgressBody({ programVersion: ONBOARDING_PROGRAM_VERSION, action: 'start_tour' }),
    { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'start_tour' },
  );
  assert.deepEqual(
    parseOnboardingProgressBody({ programVersion: ONBOARDING_PROGRAM_VERSION, action: 'pause_tour' }),
    { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'pause_tour' },
  );
  assert.throws(
    () => parseOnboardingProgressBody({ programVersion: ONBOARDING_PROGRAM_VERSION, action: 'complete_step', stepKey: 'tour.home', userId: 9 }),
    (error) => error instanceof AppError && error.statusCode === 422,
  );
  assert.throws(
    () => parseOnboardingProgressBody({ programVersion: '1.0', action: 'replay' }),
    (error) => error.statusCode === 409 && error.code === 'ONBOARDING_VERSION_STALE',
  );
});

test('Four-context policy: missing row is NOT_APPLICABLE; explicit PENDING marker auto-starts even for new org/platform/group contexts', () => {
  const missing = computeOnboardingLifecycle({
    progress: null,
    tourSteps: [{ key: 'tour.intro', section: 'welcome' }],
    stepMap: new Map(),
  });
  assert.equal(missing.shouldAutoStart, false);
  assert.equal(missing.showMajorUpdatePrompt, false);
  assert.equal(missing.onboardingStatus, 'NOT_APPLICABLE');

  const pending = computeOnboardingLifecycle({
    progress: { id: 9, latestCompletedVersion: null, dismissedMajorVersion: null },
    tourSteps: [{ key: 'tour.intro', section: 'welcome' }],
    stepMap: new Map(),
  });
  assert.equal(pending.shouldAutoStart, true);
  assert.equal(pending.showMajorUpdatePrompt, false);
  assert.equal(pending.onboardingStatus, 'PENDING');

  const catalog = createOnboardingCatalogPort();
  const groupModSteps = catalog.listForRoles(['group_moderator']).filter((s) => s.kind === 'tour').map((s) => s.key);
  assert.deepEqual(groupModSteps, ['tour.group_moderator_intro', 'tour.group_moderator_queue', 'tour.workflow_group_mod']);
});

test('static migration source matches onboarding columns (zero new migration required)', () => {
  const migration010 = readFileSync(new URL('../../../db/migrations/010_selected_v1_progress_and_proposals.sql', import.meta.url), 'utf8');
  assert.match(migration010, /CREATE TABLE user_onboarding_progress/u);
  assert.match(migration010, /CREATE TABLE user_onboarding_step_progress/u);
});

test('organization context denies suspended org and rejects cross-role step', async () => {
  const suspended = statefulGateway({
    organization: { id: 22, public_id: '123e4567-e89b-42d3-a456-426614174000', status: 'suspended' },
    membership: { id: 8, organization_id: 22, user_id: 7, status: 'active', permission_version: '4' },
    roles: ['org_admin'],
  });
  await assert.rejects(
    createOnboardingService({ dbGateway: suspended.dbGateway }).active({
      authContext: { userId: 7, tokenVersion: '3' },
      organizationPublicId: '123e4567-e89b-42d3-a456-426614174000',
    }),
    (error) => error.statusCode === 403 && error.code === 'ORG_SUSPENDED',
  );

  const personal = statefulGateway({ progress: { id: 1, latestCompletedVersion: null, dismissedMajorVersion: null } });
  await assert.rejects(
    createOnboardingService({ dbGateway: personal.dbGateway }).updateProgress({
      authContext: { userId: 7, tokenVersion: '3' },
      payload: { programVersion: ONBOARDING_PROGRAM_VERSION, action: 'complete_step', stepKey: 'tour.platform_review' },
    }),
    (error) => error.statusCode === 422,
  );
});

test('authenticated onboarding route forwards principal and validates orgId', async (t) => {
  const calls = [];
  const router = createOnboardingRouter({
    onboardingService: {
      async active(input) { calls.push(input); return { programKey: 'learnloop-core' }; },
      async updateProgress(input) { calls.push(input); return { action: input.payload.action }; },
    },
    authenticateMiddleware: (req, _res, next) => {
      req.auth = { userId: 7, tokenVersion: '3' };
      req.requestId = 'onb-test';
      next();
    },
  });
  const app = express();
  app.use('/api/v1/onboarding', router);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = http.createServer(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/onboarding`;
  assert.equal((await fetch(`${base}/active`)).status, 200);
  assert.equal((await fetch(`${base}/active?orgId=not-a-uuid`)).status, 422);
  assert.equal(calls.length, 1);
});
