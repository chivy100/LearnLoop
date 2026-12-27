import { parseConsentGrantBody } from '../../src/modules/growth/growth.schemas.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createPersonalGrowthRouter } from '../../src/modules/growth/personal-growth.routes.js';
import { createPersonalGrowthService } from '../../src/modules/growth/personal-growth.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';

function createJournalHarness({
  actorId = 7,
  actorRoles = ['learner'],
  actorTokenVersion = '3',
  dbTokenVersion = '3',
  orgStatus = 'approved',
  membershipStatus = 'active',
  isOrgMember = true,
  recipientEligible = true,
  existingConsent = false,
  consentRowStatus = 'active',
  journalExists = true,
  auditFailure = false,
  insertError = null,
  isEmployer = false,
  evidenceReviewStatus = 'unreviewed',
  evidenceHasReview = false,
} = {}) {
  const statements = [];
  const auditEvents = [];
  const coordinatorCalls = [];
  let rollbacks = 0;
  let committed = 0;

  const tx = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM organizations WHERE')) {
        const matchesOrgA = params[0] === ORG_A || params[1] === ORG_A || (params[0] === 3 && params[1] === ORG_A);
        return matchesOrgA ? [[{ id: 3, public_id: ORG_A, status: orgStatus }], []] : [[], []];
      }
      if (sql.includes('FROM users WHERE')) {
        return [[{ id: actorId, status: 'active', token_version: dbTokenVersion, email_verified_at: '2026-12-01 00:00:00.000' }], []];
      }
      if (/FROM org_memberships om\s+JOIN membership_roles mr/u.test(sql) && sql.includes('role_code IN')) {
        return recipientEligible ? [[{ id: 88 }], []] : [[], []];
      }
      if (sql.includes('FROM membership_roles WHERE org_membership_id = ? AND status = \'active\' AND role_code IN')) {
        return recipientEligible ? [[{ role_code: 'instructor' }], []] : [[], []];
      }
      if (sql.includes('FROM org_memberships om JOIN membership_roles')) {
        return isEmployer ? [[{ role_code: 'employer' }], []] : [[{ role_code: 'learner' }], []];
      }
      if (sql.includes('FROM org_memberships WHERE')) {
        if (!isOrgMember) return [[], []];
        return [[{ id: 30, organization_id: 3, user_id: actorId, status: membershipStatus, permission_version: '1' }], []];
      }
      if (sql.includes('FROM membership_roles WHERE')) {
        return [actorRoles.map((role_code) => ({ role_code })), []];
      }
      if (sql.startsWith('SELECT id FROM learning_journals')) {
        return journalExists ? [[{ id: 44 }], []] : [[], []];
      }
      if (sql.includes('FROM consent_records WHERE owner_user_id = ? AND grantee_user_id = ?')) {
        return existingConsent ? [[{ id: 91 }], []] : [[], []];
      }
      if (sql.startsWith('INSERT INTO consent_records')) {
        if (insertError) throw insertError;
        return [{ insertId: 92 }, []];
      }
      if (sql.startsWith('SELECT id, status, org_scope_id, grantee_user_id, learning_journal_id FROM consent_records')) {
        return [[{ id: 44, status: consentRowStatus, org_scope_id: 3, grantee_user_id: 9, learning_journal_id: 44 }], []];
      }
      if (sql.startsWith('UPDATE consent_records')) {
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM consent_records c') && sql.includes('JOIN learning_journals j')) {
        return existingConsent
          ? [[{
              id: 44,
              title: 'Private reflection',
              body: 'Secret journal text',
              created_at: '2026-12-20T00:00:00.000Z',
              updated_at: '2026-12-20T00:00:00.000Z',
              purpose_code: 'mentoring',
              granted_at: '2026-12-20T00:00:00.000Z',
              owner_public_id: 'user-7',
              owner_display_name: 'Owner Learner',
            }], []]
          : [[], []];
      }
      if (sql.startsWith('SELECT id FROM skill_evidence_reviews')) {
        return evidenceHasReview ? [[{ id: 90 }], []] : [[], []];
      }
      if (sql.startsWith('DELETE FROM skill_evidence')) {
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM skill_evidence') && sql.includes('FOR UPDATE')) {
        return [[{
          id: 50,
          user_skill_id: 60,
          title: 'Old title',
          evidence_type: 'github',
          description: null,
          evidence_url: 'https://example.test/old',
          completed_on: null,
          visibility: 'private',
          review_status: evidenceReviewStatus,
          status: 'active',
          redaction_state: 'active',
        }], []];
      }
      if (sql.startsWith('UPDATE skill_evidence')) {
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM skill_evidence') && sql.includes('LIMIT 1')) {
        return [[{
          id: 50,
          user_skill_id: 60,
          title: 'Updated title',
          evidence_type: 'portfolio',
          description: null,
          evidence_url: 'https://example.test/new',
          completed_on: null,
          visibility: 'private',
          review_status: evidenceReviewStatus,
          created_at: '2026-12-20T00:00:00.000Z',
          updated_at: '2026-12-21T00:00:00.000Z',
        }], []];
      }
      if (sql.startsWith('SELECT id, archived_at FROM user_skills')) return [[{ id: 1, archived_at: null }], []];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const dbGateway = {
    async withTransaction(callback) {
      try {
        const result = await callback(tx);
        committed += 1;
        return result;
      } catch (error) {
        rollbacks += 1;
        throw error;
      }
    },
  };
  const auditWriter = {
    async record(event) {
      assert.equal(event.tx, tx);
      auditEvents.push(event);
      if (auditFailure) throw new Error('audit failure');
    },
  };
  const realCoordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter,
    policyEvaluator: evaluateAuthorization,
  });
  const coordinator = {
    async runAuthorizedTransaction(args) {
      coordinatorCalls.push({
        hasAuditEvent: Boolean(args.auditEvent),
        actionCode: args.auditEvent?.actionCode ?? null,
        retrySafe: args.retrySafe,
      });
      return realCoordinator.runAuthorizedTransaction(args);
    },
  };
  const notifier = createFakeNotifier();
  const service = createPersonalGrowthService({ dbGateway, coordinator, auditWriter, notifier });
  const authContext = { userId: actorId, userPublicId: `user-${actorId}`, tokenVersion: actorTokenVersion };
  return {
    service,
    authContext,
    notifier,
    statements,
    auditEvents,
    coordinatorCalls,
    get rollbacks() { return rollbacks; },
    get committed() { return committed; },
  };
}

test('grantJournalConsent and getSharedJournal fail closed when coordinator is omitted', async () => {
  let dbTouched = false;
  const service = createPersonalGrowthService({
    dbGateway: { async withTransaction() { dbTouched = true; } },
  });
  const authContext = { userId: 7, userPublicId: 'user-7', tokenVersion: '1' };
  await assert.rejects(
    service.grantJournalConsent({ authContext, journalId: '44', payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' } }),
    { statusCode: 500, code: 'INTERNAL_ERROR' },
  );
  await assert.rejects(
    service.getSharedJournal({ authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 500, code: 'INTERNAL_ERROR' },
  );
  assert.equal(dbTouched, false);
});

test('grantJournalConsent uses coordinator, DAG, zero-journal audit, rollback, and 1205 mapping', async () => {
  const ok = createJournalHarness();
  const created = await ok.service.grantJournalConsent({
    authContext: ok.authContext,
    journalId: '44',
    payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' },
    requestId: 'req-grant',
  });
  assert.equal(created.status, 'active');
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.coordinatorCalls[0].actionCode, 'GROWTH_JOURNAL_CONSENT_GRANTED');
  assert.equal(ok.coordinatorCalls[0].retrySafe, false);
  assert.equal(ok.auditEvents.length, 1);
  assert.equal(JSON.stringify(ok.auditEvents[0]).includes('Secret journal text'), false);

  const lockSqls = ok.statements.filter(({ sql }) => /FOR (SHARE|UPDATE)/u.test(sql)).map(({ sql }) => sql);
  assert.match(lockSqls[0], /FROM organizations WHERE.*FOR SHARE/su);
  assert.match(lockSqls[1], /FROM users WHERE.*FOR SHARE/su);
  assert.match(lockSqls[2], /FROM org_memberships WHERE.*FOR SHARE/su);
  assert.match(lockSqls[3], /FROM membership_roles WHERE.*FOR SHARE/su);
  assert.match(lockSqls[4], /FROM users WHERE.*FOR SHARE/su);
  assert.match(lockSqls[5], /FROM org_memberships WHERE.*FOR SHARE/su);
  assert.match(lockSqls[6], /FROM membership_roles WHERE.*role_code IN.*FOR SHARE/su);
  assert.match(lockSqls[7], /FROM learning_journals WHERE.*FOR UPDATE/su);
  assert.match(lockSqls[8], /FROM consent_records WHERE.*FOR UPDATE/su);

  const unverifiedGrantee = createJournalHarness();
  const unverifiedTx = {
    async execute(sql, params = []) {
      if (sql.includes('SELECT id, status, email_verified_at FROM users')) {
        return [[{ id: 9, status: 'active', email_verified_at: null }], []];
      }
      if (sql.includes('FROM organizations WHERE')) return [[{ id: 3, public_id: ORG_A, status: 'approved' }], []];
      if (sql.includes('FROM users WHERE')) return [[{ id: 7, status: 'active', token_version: '3' }], []];
      if (sql.includes('FROM org_memberships WHERE')) return [[{ id: 30, organization_id: 3, user_id: 7, status: 'active', permission_version: '1' }], []];
      if (sql.includes('FROM membership_roles WHERE')) return [[{ role_code: 'learner' }], []];
      if (sql.startsWith('SELECT id FROM learning_journals')) return [[{ id: 44 }], []];
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
  const unverifiedGateway = { async withTransaction(cb) { return cb(unverifiedTx); } };
  const unverifiedCoordinator = createAuthzTransactionCoordinator({ dbGateway: unverifiedGateway, auditWriter: { async record() {} }, policyEvaluator: evaluateAuthorization });
  const unverifiedService = createPersonalGrowthService({ dbGateway: unverifiedGateway, coordinator: unverifiedCoordinator, auditWriter: { async record() {} } });
  await assert.rejects(
    unverifiedService.grantJournalConsent({ authContext: unverifiedGrantee.authContext, journalId: '44', payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' } }),
    { statusCode: 403, code: 'FORBIDDEN' },
  );

  await assert.rejects(
    ok.service.grantJournalConsent({
      authContext: ok.authContext,
      journalId: '44',
      payload: { granteeUserId: '7', orgId: ORG_A, purpose: 'mentoring' },
    }),
    { statusCode: 403, code: 'FORBIDDEN' },
  );

  const dup = createJournalHarness({ existingConsent: true });
  await assert.rejects(
    dup.service.grantJournalConsent({
      authContext: dup.authContext,
      journalId: '44',
      payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' },
    }),
    { statusCode: 409, code: 'CONFLICT' },
  );

  const auditFail = createJournalHarness({ auditFailure: true });
  await assert.rejects(
    auditFail.service.grantJournalConsent({
      authContext: auditFail.authContext,
      journalId: '44',
      payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' },
    }),
    /audit failure/u,
  );
  assert.equal(auditFail.rollbacks, 1);
  assert.equal(auditFail.committed, 0);

  const lockTimeout = createJournalHarness({ insertError: Object.assign(new Error('timeout'), { errno: 1205 }) });
  await assert.rejects(
    lockTimeout.service.grantJournalConsent({
      authContext: lockTimeout.authContext,
      journalId: '44',
      payload: { granteeUserId: '9', orgId: ORG_A, purpose: 'mentoring' },
    }),
    { statusCode: 503, code: 'DB_LOCK_TIMEOUT' },
  );
});

test('getSharedJournal enforces coordinator authz, anti-disclosure 404, and PRIVATE_JOURNAL_FORBIDDEN', async () => {
  const ok = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], existingConsent: true });
  const shared = await ok.service.getSharedJournal({ authContext: ok.authContext, organizationPublicId: ORG_A, journalId: '44' });
  assert.equal(shared.title, 'Private reflection');
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.auditEvents.length, 0);

  const revokedConsent = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], existingConsent: false });
  await assert.rejects(
    revokedConsent.service.getSharedJournal({ authContext: revokedConsent.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 403, code: 'PRIVATE_JOURNAL_FORBIDDEN' },
  );

  const suspended = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], orgStatus: 'suspended' });
  await assert.rejects(
    suspended.service.getSharedJournal({ authContext: suspended.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 403, code: 'ORG_SUSPENDED' },
  );

  const revokedMember = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], membershipStatus: 'revoked' });
  await assert.rejects(
    revokedMember.service.getSharedJournal({ authContext: revokedMember.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 403, code: 'MEMBERSHIP_REVOKED' },
  );

  const nonMember = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], isOrgMember: false });
  await assert.rejects(
    nonMember.service.getSharedJournal({ authContext: nonMember.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 404, code: 'RESOURCE_NOT_FOUND' },
  );

  const missingOrg = createJournalHarness({ actorId: 9, actorRoles: ['instructor'] });
  await assert.rejects(
    missingOrg.service.getSharedJournal({ authContext: missingOrg.authContext, organizationPublicId: ORG_B, journalId: '44' }),
    { statusCode: 404, code: 'RESOURCE_NOT_FOUND' },
  );

  const stale = createJournalHarness({ actorId: 9, actorRoles: ['instructor'], actorTokenVersion: '1', dbTokenVersion: '3' });
  await assert.rejects(
    stale.service.getSharedJournal({ authContext: stale.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 401, code: 'TOKEN_VERSION_STALE' },
  );

  const learner = createJournalHarness({ actorId: 9, actorRoles: ['learner'] });
  await assert.rejects(
    learner.service.getSharedJournal({ authContext: learner.authContext, organizationPublicId: ORG_A, journalId: '44' }),
    { statusCode: 403, code: 'FORBIDDEN' },
  );

  const ownerRevokeNoOrg = createJournalHarness({ actorId: 7, isOrgMember: false, consentRowStatus: 'active' });
  const revoked = await ownerRevokeNoOrg.service.revokeJournalConsent({ authContext: ownerRevokeNoOrg.authContext, consentId: '44', requestId: 'req-rev' });
  assert.equal(revoked.status, 'revoked');
  assert.equal(ownerRevokeNoOrg.auditEvents.length, 1);
  assert.equal(ownerRevokeNoOrg.auditEvents[0].requestId, 'req-rev');
});

test('updateEvidence and deleteEvidence enforce lifecycle, URL safety, mass-assignment, and review protection', async () => {
  const unreviewed = createJournalHarness({ evidenceReviewStatus: 'unreviewed', evidenceHasReview: false });
  const updated = await unreviewed.service.updateEvidence({
    authContext: unreviewed.authContext,
    userSkillId: '60',
    evidenceId: '50',
    payload: { title: 'Updated title', evidenceUrl: 'https://example.test/new', evidenceType: 'portfolio' },
  });
  assert.equal(updated.evidenceUrl, 'https://example.test/new');
  const deleted = await unreviewed.service.deleteEvidence({ authContext: unreviewed.authContext, userSkillId: '60', evidenceId: '50' });
  assert.equal(deleted.deleted, true);

  const needsRevision = createJournalHarness({ evidenceReviewStatus: 'needs_revision', evidenceHasReview: true });
  await needsRevision.service.updateEvidence({
    authContext: needsRevision.authContext,
    userSkillId: '60',
    evidenceId: '50',
    payload: { evidenceUrl: 'https://example.test/fixed' },
  });
  await assert.rejects(
    needsRevision.service.deleteEvidence({ authContext: needsRevision.authContext, userSkillId: '60', evidenceId: '50' }),
    { statusCode: 409, code: 'CONFLICT' },
  );

  await assert.rejects(
    unreviewed.service.updateEvidence({
      authContext: unreviewed.authContext,
      userSkillId: '60',
      evidenceId: '50',
      payload: { evidenceUrl: 'javascript:alert(1)' },
    }),
    { statusCode: 422, code: 'UNSAFE_URL_SCHEME' },
  );
  await assert.rejects(
    unreviewed.service.updateEvidence({
      authContext: unreviewed.authContext,
      userSkillId: '60',
      evidenceId: '50',
      payload: { title: 'Bad', reviewStatus: 'approved' },
    }),
    { statusCode: 422, code: 'VALIDATION_ERROR' },
  );

  const approved = createJournalHarness({ evidenceReviewStatus: 'approved', evidenceHasReview: true });
  await assert.rejects(
    approved.service.updateEvidence({
      authContext: approved.authContext,
      userSkillId: '60',
      evidenceId: '50',
      payload: { title: 'Cannot edit' },
    }),
    { statusCode: 409, code: 'CONFLICT' },
  );
});

test('gap-explanation AI explainGapWithAi fails closed and routes enforce JSON Content-Type', async (t) => {
  const h = createJournalHarness({ isEmployer: false });
  await assert.rejects(
    h.service.explainGapWithAi({ authContext: h.authContext, payload: {} }),
    { statusCode: 403, code: 'FEATURE_DISABLED' },
  );
  const emp = createJournalHarness({ isEmployer: true });
  await assert.rejects(
    emp.service.explainGapWithAi({ authContext: emp.authContext, payload: {} }),
    { statusCode: 403, code: 'FORBIDDEN' },
  );

  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req-ct'; next(); });
  const auth = (req, _res, next) => {
    req.auth = { userId: 7, userPublicId: 'user-7', tokenVersion: '3' };
    return next();
  };
  app.use('/api/v1', createPersonalGrowthRouter({ service: h.service, authenticateMiddleware: auth, rateLimiters }));
  app.use(createGlobalErrorHandler());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const badPatch = await fetch(`${base}/api/v1/growth/profile`, {
      method: 'PATCH',
      headers: { 'content-type': 'text/plain' },
      body: 'not-json',
    });
    assert.equal(badPatch.status, 400);
    assert.equal((await badPatch.json()).error.code, 'INVALID_CONTENT_TYPE');

    const aiOff = await fetch(`${base}/api/v1/growth/gap-analysis/ai-explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(aiOff.status, 403);
    assert.equal((await aiOff.json()).error.code, 'FEATURE_DISABLED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('A2 lockOwner rejects stale token_version before owner-scoped mutations', async () => {
  const statements = [];
  const tx = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '5' }], []];
      throw new Error(`Unexpected mutation after stale token check: ${sql}`);
    },
  };
  const service = createPersonalGrowthService({ dbGateway: { async withTransaction(cb) { return cb(tx); } } });
  await assert.rejects(
    service.createJournal({ authContext: { userId: 7, tokenVersion: '4' }, payload: { title: 'Note', body: 'Body' } }),
    { statusCode: 401, code: 'TOKEN_VERSION_STALE' },
  );
  await assert.rejects(
    service.patchProfile({ authContext: { userId: 7, tokenVersion: '4' }, payload: { headline: 'Updated' } }),
    { statusCode: 401, code: 'TOKEN_VERSION_STALE' },
  );
  assert.equal(statements.every(({ sql }) => /^SELECT\b/iu.test(sql)), true);
});

test('A4 deleteSkill and deleteGoal enforce FK restrict checks and map concurrent errno 1451 to 409', async () => {
  const attemptStmts = [];
  const skillAttemptService = createPersonalGrowthService({
    dbGateway: {
      async withTransaction(cb) {
        return cb({
          async execute(sql) {
            attemptStmts.push(sql);
            if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
            if (sql.includes('FROM skill_evidence')) return [[], []];
            if (sql.includes('FROM skill_check_attempts')) return [[{ id: 99 }], []];
            throw new Error(`Unexpected SQL: ${sql}`);
          },
        });
      },
    },
  });
  await assert.rejects(
    skillAttemptService.deleteSkill({ authContext: { userId: 7, tokenVersion: '1' }, skillId: '10' }),
    { statusCode: 409, code: 'CONFLICT' },
  );
  assert.equal(attemptStmts.some((sql) => sql.startsWith('DELETE')), false);

  const skillRaceService = createPersonalGrowthService({
    dbGateway: {
      async withTransaction(cb) {
        return cb({
          async execute(sql) {
            if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
            if (sql.includes('FROM skill_evidence')) return [[], []];
            if (sql.includes('FROM skill_check_attempts')) return [[], []];
            if (sql.startsWith('DELETE FROM user_skills')) throw Object.assign(new Error('FK restrict'), { errno: 1451, code: 'ER_ROW_IS_REFERENCED_2' });
            throw new Error(`Unexpected SQL: ${sql}`);
          },
        });
      },
    },
  });
  await assert.rejects(
    skillRaceService.deleteSkill({ authContext: { userId: 7, tokenVersion: '1' }, skillId: '10' }),
    { statusCode: 409, code: 'CONFLICT' },
  );

  const goalStmts = [];
  const goalRoadmapService = createPersonalGrowthService({
    dbGateway: {
      async withTransaction(cb) {
        return cb({
          async execute(sql) {
            goalStmts.push(sql);
            if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
            if (sql.includes('FROM roadmaps')) return [[{ id: 55 }], []];
            throw new Error(`Unexpected SQL: ${sql}`);
          },
        });
      },
    },
  });
  await assert.rejects(
    goalRoadmapService.deleteGoal({ authContext: { userId: 7, tokenVersion: '1' }, goalId: '20' }),
    { statusCode: 409, code: 'CONFLICT' },
  );
  assert.equal(goalStmts.some((sql) => sql.startsWith('DELETE')), false);

  const goalRaceService = createPersonalGrowthService({
    dbGateway: {
      async withTransaction(cb) {
        return cb({
          async execute(sql) {
            if (sql.includes('FROM users WHERE id = ?')) return [[{ id: 7, status: 'active', token_version: '1' }], []];
            if (sql.includes('FROM roadmaps')) return [[], []];
            if (sql.startsWith('DELETE FROM career_goals')) throw Object.assign(new Error('FK restrict'), { errno: 1451, code: 'ER_ROW_IS_REFERENCED_2' });
            throw new Error(`Unexpected SQL: ${sql}`);
          },
        });
      },
    },
  });
  await assert.rejects(
    goalRaceService.deleteGoal({ authContext: { userId: 7, tokenVersion: '1' }, goalId: '20' }),
    { statusCode: 409, code: 'CONFLICT' },
  );
});

test('the sharing purpose is a code: non-ASCII text is a validation error, never a database error', () => {
  const body = (purpose) => ({ granteeUserId: '9', orgId: '00000000-0000-4000-8000-000000000101', purpose });
  assert.equal(parseConsentGrantBody(body('progress_review')).purpose, 'progress_review');
  assert.throws(() => parseConsentGrantBody(body('góp ý')), { statusCode: 422 });
});
