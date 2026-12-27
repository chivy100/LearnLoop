import test from 'node:test';
import assert from 'node:assert/strict';
import { createServerRuntime } from '../../src/server.js';
import { createPersonalGrowthService } from '../../src/modules/growth/personal-growth.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';

function createEvidenceHarness({
  actorId = 9,
  actorTokenVersion = '4',
  actorDbTokenVersion = '4',
  actorRoles = ['instructor'],
  ownerId = 7,
  orgStatus = 'approved',
  membershipStatus = 'active',
  isOrgMember = true,
  assignmentActive = true,
  evidenceStatus = 'pending_review',
  activeShareExists = false,
  priorReviewOutcome = null,
  shareLookupFails = false,
  reviewInsertError = null,
  auditFailure = false,
  queueRows = null,
} = {}) {
  const statements = [];
  const auditEvents = [];
  const coordinatorCalls = [];
  let rollbacks = 0;
  let committed = 0;
  let currentReviewStatus = evidenceStatus;
  let currentActiveShare = activeShareExists;

  const tx = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM organizations WHERE')) {
        const matchesOrgA = params[0] === ORG_A || params[1] === ORG_A || (params[0] === 3 && params[1] === ORG_A);
        return matchesOrgA ? [[{ id: 3, public_id: ORG_A, status: orgStatus }], []] : [[], []];
      }
      if (sql.includes('FROM users WHERE')) {
        return [[{ id: actorId, status: 'active', token_version: actorDbTokenVersion }], []];
      }
      if (sql.includes('FROM org_memberships WHERE')) {
        if (!isOrgMember) return [[], []];
        return [[{ id: 30, organization_id: 3, user_id: actorId, status: membershipStatus, permission_version: '1' }], []];
      }
      if (sql.includes('FROM membership_roles WHERE')) {
        return [actorRoles.map((role_code) => ({ role_code })), []];
      }
      if (sql.startsWith('SELECT id, user_skill_id, review_status, status, redaction_state FROM skill_evidence')) {
        return currentReviewStatus
          ? [[{ id: 50, user_skill_id: 60, review_status: currentReviewStatus, status: 'active', redaction_state: 'active' }], []]
          : [[], []];
      }
      if (sql.startsWith('SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ? AND organization_id = ?')) {
        return currentActiveShare ? [[{ id: 70 }], []] : [[], []];
      }
      if (sql.startsWith('INSERT INTO membership_scoped_shares')) {
        currentActiveShare = true;
        return [{ insertId: 71 }, []];
      }
      if (sql.includes('FROM membership_scoped_shares share') && sql.includes('JOIN canonical_skills cs')) {
        assert.equal(sql.includes('cm.organization_id'), false, 'cohort_memberships has no organization_id column');
        assert.match(sql, /JOIN cohorts c ON c\.id = cm\.cohort_id/su);
        assert.match(sql, /se\.owner_user_id <> \?/su);
        const reviewerUserIdParam = params[1];
        const reviewerMembershipIdParam = params[2];
        const rawRows = queueRows ?? [
          {
            evidence_id: 50,
            owner_user_id: ownerId,
            user_skill_id: 60,
            title: 'Portfolio',
            evidence_type: 'portfolio',
            description: null,
            evidence_url: 'https://example.test/evidence',
            completed_on: null,
            review_status: 'pending_review',
            created_at: '2026-12-20T00:00:00.000Z',
            proficiency_level: 'intermediate',
            verification_status: 'self_reported',
            skill_name: 'Node.js',
            owner_public_id: `user-${ownerId}`,
            owner_display_name: 'Owner User',
            owner_membership_id: 70,
          },
        ];
        if (!assignmentActive) return [[], []];
        const limitParam = params[params.length - 1];
        const filtered = rawRows
          .filter((row) => String(row.owner_user_id) !== String(reviewerUserIdParam) && String(row.owner_membership_id) !== String(reviewerMembershipIdParam))
          .slice(0, Number(limitParam));
        return [filtered, []];
      }
      if (sql.includes('FROM membership_scoped_shares share') && sql.includes('JOIN skill_evidence se')) {
        if (shareLookupFails) throw new Error('share lookup db failure');
        return currentActiveShare ? [[{ id: 70, organization_id: 3, review_status: currentReviewStatus }], []] : [[], []];
      }
      if (sql.includes('SELECT assessment_outcome FROM skill_evidence_reviews')) {
        return priorReviewOutcome ? [[{ assessment_outcome: priorReviewOutcome }], []] : [[], []];
      }
      if (sql.startsWith('UPDATE membership_scoped_shares')) {
        currentActiveShare = false;
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('SELECT id FROM membership_scoped_shares WHERE skill_evidence_id = ?')) {
        return currentActiveShare ? [[{ id: 70 }], []] : [[], []];
      }
      if (sql.startsWith("UPDATE skill_evidence SET visibility = 'private'")) {
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith("UPDATE skill_evidence SET visibility = 'shared_scoped'")) {
        currentReviewStatus = 'pending_review';
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('FROM skill_evidence se') && sql.includes('JOIN membership_scoped_shares share')) {
        return currentReviewStatus
          ? [[{
              id: 50,
              user_skill_id: 60,
              owner_user_id: ownerId,
              review_status: currentReviewStatus,
              status: 'active',
              redaction_state: 'active',
              evidence_url: 'https://example.test/evidence',
              org_membership_id: 70,
              verification_status: 'self_reported',
            }], []]
          : [[], []];
      }
      if (sql.includes('SELECT ia.id FROM cohort_memberships')) {
        assert.equal(sql.includes('cm.organization_id'), false, 'cohort_memberships has no organization_id column');
        assert.match(sql, /JOIN cohorts c ON c\.id = cm\.cohort_id/su);
        return assignmentActive ? [[{ id: 80 }], []] : [[], []];
      }
      if (sql.startsWith('SELECT DISTINCT ia.user_id AS userId')) return [[{ userId: 9 }], []];
      if (sql.startsWith('INSERT INTO skill_evidence_reviews')) {
        if (reviewInsertError) throw reviewInsertError;
        return [{ insertId: 90 }, []];
      }
      if (sql.startsWith('UPDATE skill_evidence SET review_status')) {
        currentReviewStatus = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('UPDATE user_skills SET verification_status')) {
        return [{ affectedRows: 1 }, []];
      }
      if (sql.startsWith('SELECT id, archived_at FROM user_skills')) return [[{ id: 1, archived_at: null }], []];
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  let transactionTail = Promise.resolve();
  const dbGateway = {
    async withTransaction(callback) {
      const prior = transactionTail;
      let release;
      transactionTail = new Promise((resolve) => { release = resolve; });
      await prior;
      try {
        const result = await callback(tx);
        committed += 1;
        return result;
      } catch (error) {
        rollbacks += 1;
        throw error;
      } finally {
        release();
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
        authzCriteria: args.authzCriteria,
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

function runtimeEnv() {
  return {
    NODE_ENV: 'development', APP_ENV: 'development', HOST: '127.0.0.1', PORT: '3000', TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173', MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3307',
    MYSQL_USER: 'synthetic_app', MYSQL_PASSWORD: 'synthetic-only-test-secret', MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_CONNECTION_LIMIT: '2', MYSQL_SSL_CA: 'C:/not-read/ca.pem', MYSQL_TLS_SERVER_NAME: 'mysql.example.test',
    ACCESS_JWT_TTL_SECONDS: '900', REFRESH_IDLE_TTL_SECONDS: '3600', REFRESH_ABSOLUTE_TTL_SECONDS: '7200',
    JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE', MAIL_TRANSPORT_MODE: 'disabled',
    AI_PROVIDER_MODE: 'mock_deterministic', AI_UC_03_ENABLED: 'false', HTTP_DEFAULT_PAGE_SIZE: '20',
    HTTP_MAX_PAGE_SIZE: '100', JSON_BODY_LIMIT_BYTES: '262144', LOG_LEVEL: 'error',
  };
}

test('fails closed with 500 when coordinator is omitted on org-scoped evidence operations', async () => {
  let dbTouched = false;
  const service = createPersonalGrowthService({
    dbGateway: { async withTransaction() { dbTouched = true; } },
  });
  const authContext = { userId: 7, userPublicId: 'user-7', tokenVersion: '4' };
  await assert.rejects(service.shareEvidence({ authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), { statusCode: 500, code: 'INTERNAL_ERROR' });
  await assert.rejects(service.revokeEvidenceShare({ authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), { statusCode: 500, code: 'INTERNAL_ERROR' });
  await assert.rejects(service.listEvidenceReviewQueue({ authContext, organizationPublicId: ORG_A }), { statusCode: 500, code: 'INTERNAL_ERROR' });
  await assert.rejects(service.decideEvidenceReview({ authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 500, code: 'INTERNAL_ERROR' });
  assert.equal(dbTouched, false);
});

test('runtime DI mounts evidence review and share routes through shared coordinator without connecting to MySQL', async () => {
  const runtime = createServerRuntime({ rawEnv: runtimeEnv() });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  try {
    const queue = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews`);
    assert.equal(queue.status, 401);
    const decision = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews/50/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ outcome: 'approved' }),
    });
    assert.equal(decision.status, 401);
    const share = await fetch(`${base}/api/v1/growth/skills/60/evidences/50/share`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ orgId: ORG_A }),
    });
    assert.equal(share.status, 401);
  } finally {
    await runtime.shutdown();
  }
});

test('shareEvidence runs via coordinator with DAG order, live audit, duplicate 409, suspended 403, and audit rollback', async () => {
  const ok = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'unreviewed', activeShareExists: false });
  const shared = await ok.service.shareEvidence({ authContext: ok.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A }, requestId: 'req-share' });
  assert.equal(shared.visibility, 'shared_scoped');
  assert.equal(shared.reviewStatus, 'pending_review');
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.coordinatorCalls[0].actionCode, 'GROWTH_EVIDENCE_SHARED');
  assert.equal(ok.coordinatorCalls[0].retrySafe, false);
  assert.equal(ok.auditEvents.length, 1);
  assert.equal(ok.auditEvents[0].actorUserId, 7);
  assert.equal(ok.auditEvents[0].organizationId, 3);

  const lockSqls = ok.statements.filter(({ sql }) => /FOR (SHARE|UPDATE)/u.test(sql)).map(({ sql }) => sql);
  assert.match(lockSqls[0], /FROM organizations WHERE.*FOR SHARE/u);
  assert.match(lockSqls[1], /FROM users WHERE.*FOR SHARE/u);
  assert.match(lockSqls[2], /FROM org_memberships WHERE.*FOR SHARE/u);
  assert.match(lockSqls[3], /FROM membership_roles WHERE.*FOR SHARE/u);
  assert.match(lockSqls[4], /FROM skill_evidence WHERE.*FOR UPDATE/u);
  assert.match(lockSqls[5], /FROM membership_scoped_shares WHERE.*FOR UPDATE/u);

  const dup = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'pending_review', activeShareExists: true });
  await assert.rejects(dup.service.shareEvidence({ authContext: dup.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), { statusCode: 409 });
  assert.equal(dup.auditEvents.length, 0);

  const suspended = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], orgStatus: 'suspended', evidenceStatus: 'unreviewed' });
  await assert.rejects(suspended.service.shareEvidence({ authContext: suspended.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), { statusCode: 403, code: 'ORG_SUSPENDED' });
  assert.equal(suspended.auditEvents.length, 0);

  const auditFail = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'unreviewed', auditFailure: true });
  await assert.rejects(auditFail.service.shareEvidence({ authContext: auditFail.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), /audit failure/u);
  assert.equal(auditFail.rollbacks, 1);
  assert.equal(auditFail.committed, 0);

  const resubmit = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'needs_revision', activeShareExists: true });
  const resubRes = await resubmit.service.shareEvidence({ authContext: resubmit.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A }, requestId: 'req-resub' });
  assert.equal(resubRes.resubmitted, true);
  assert.equal(resubRes.reviewStatus, 'pending_review');
  assert.equal(resubRes.shareId, '70');
  assert.equal(resubmit.statements.some(({ sql }) => sql.startsWith('INSERT INTO membership_scoped_shares')), false);
  assert.equal(resubmit.auditEvents.length, 1);
});

test('revokeEvidenceShare runs via coordinator, propagates audit rollback, and skips audit on persistence failure', async () => {
  const ok = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], activeShareExists: true });
  const result = await ok.service.revokeEvidenceShare({ authContext: ok.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A }, requestId: 'req-rev' });
  assert.equal(result.visibility, 'private');
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.coordinatorCalls[0].actionCode, 'GROWTH_EVIDENCE_SHARE_REVOKED');
  assert.equal(ok.auditEvents[0].actorUserId, 7);
  assert.equal(ok.auditEvents[0].organizationId, 3);

  const auditFail = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], activeShareExists: true, auditFailure: true });
  await assert.rejects(auditFail.service.revokeEvidenceShare({ authContext: auditFail.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), /audit failure/u);
  assert.equal(auditFail.rollbacks, 1);
  assert.equal(auditFail.committed, 0);

  const dbFail = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], activeShareExists: true, shareLookupFails: true });
  await assert.rejects(dbFail.service.revokeEvidenceShare({ authContext: dbFail.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A } }), /share lookup db failure/u);
  assert.equal(dbFail.rollbacks, 1);
  assert.equal(dbFail.auditEvents.length, 0);

  // revoking last share on never-reviewed pending_review returns to unreviewed (editable)
  assert.equal(result.reviewStatus, 'unreviewed');
  assert.equal(ok.statements.some(({ sql }) => sql.includes("review_status = ?")), true);

  // revoking last share on resubmitted pending_review restores prior needs_revision outcome
  const resubRevoke = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'pending_review', activeShareExists: true, priorReviewOutcome: 'needs_revision' });
  const resubResult = await resubRevoke.service.revokeEvidenceShare({ authContext: resubRevoke.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A }, requestId: 'req-rev-2' });
  assert.equal(resubResult.visibility, 'private');
  assert.equal(resubResult.reviewStatus, 'needs_revision');
  const updateCall = resubRevoke.statements.find(({ sql }) => sql.startsWith("UPDATE skill_evidence SET visibility = 'private', review_status = ?"));
  assert.deepEqual(updateCall.params, ['needs_revision', '50', 7]);

  // approved evidence stays approved when share is revoked
  const approvedRevoke = createEvidenceHarness({ actorId: 7, actorRoles: ['learner'], evidenceStatus: 'approved', activeShareExists: true });
  const approvedResult = await approvedRevoke.service.revokeEvidenceShare({ authContext: approvedRevoke.authContext, userSkillId: '60', evidenceId: '50', payload: { orgId: ORG_A }, requestId: 'req-rev-3' });
  assert.equal(approvedResult.visibility, 'private');
  assert.equal(approvedResult.reviewStatus, 'approved');
  assert.equal(approvedRevoke.statements.some(({ sql }) => sql.startsWith("UPDATE skill_evidence SET visibility = 'private', review_status = ?")), false);
});

test('listEvidenceReviewQueue enforces coordinator org authorization, anti-disclosure, and assignment filtering', async () => {
  const ok = createEvidenceHarness({
    queueRows: [
      { evidence_id: 50, owner_user_id: 7, user_skill_id: 60, title: 'Assigned', evidence_type: 'portfolio', description: null, evidence_url: 'https://example.test/a', completed_on: null, review_status: 'pending_review', created_at: '2026-12-20T00:00:00.000Z', proficiency_level: 'intermediate', verification_status: 'self_reported', skill_name: 'Node.js', owner_public_id: 'user-7', owner_display_name: 'Learner A', owner_membership_id: 70 },
      { evidence_id: 51, owner_user_id: 9, user_skill_id: 61, title: 'Own item', evidence_type: 'portfolio', description: null, evidence_url: 'https://example.test/b', completed_on: null, review_status: 'pending_review', created_at: '2026-12-20T00:00:00.000Z', proficiency_level: 'intermediate', verification_status: 'self_reported', skill_name: 'Node.js', owner_public_id: 'user-9', owner_display_name: 'Self', owner_membership_id: 30 },
    ],
  });
  const items = await ok.service.listEvidenceReviewQueue({ authContext: ok.authContext, organizationPublicId: ORG_A });
  assert.equal(items.length, 1);
  assert.equal(items[0].evidenceId, '50');
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.coordinatorCalls[0].authzCriteria.isMutation, false);
  assert.equal(ok.auditEvents.length, 0);
  assert.equal(ok.statements.filter(({ sql }) => sql.includes('FROM membership_scoped_shares share')).length, 1);

  const unassigned = createEvidenceHarness({ assignmentActive: false });
  assert.deepEqual(await unassigned.service.listEvidenceReviewQueue({ authContext: unassigned.authContext, organizationPublicId: ORG_A }), []);

  const learner = createEvidenceHarness({ actorRoles: ['learner'] });
  await assert.rejects(learner.service.listEvidenceReviewQueue({ authContext: learner.authContext, organizationPublicId: ORG_A }), { statusCode: 403, code: 'FORBIDDEN' });

  const suspended = createEvidenceHarness({ orgStatus: 'suspended' });
  await assert.rejects(suspended.service.listEvidenceReviewQueue({ authContext: suspended.authContext, organizationPublicId: ORG_A }), { statusCode: 403, code: 'ORG_SUSPENDED' });

  const revoked = createEvidenceHarness({ membershipStatus: 'revoked' });
  await assert.rejects(revoked.service.listEvidenceReviewQueue({ authContext: revoked.authContext, organizationPublicId: ORG_A }), { statusCode: 403, code: 'MEMBERSHIP_REVOKED' });

  const nonMember = createEvidenceHarness({ isOrgMember: false });
  await assert.rejects(nonMember.service.listEvidenceReviewQueue({ authContext: nonMember.authContext, organizationPublicId: ORG_A }), { statusCode: 404, code: 'RESOURCE_NOT_FOUND' });
});

test('decideEvidenceReview enforces authorization, anti-disclosure, stale token, self-review, and ordering via coordinator', async () => {
  const unassigned = createEvidenceHarness({ assignmentActive: false });
  await assert.rejects(unassigned.service.decideEvidenceReview({ authContext: unassigned.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 403 });
  assert.equal(unassigned.statements.some(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')), false);
  assert.equal(unassigned.auditEvents.length, 0);
  assert.equal(unassigned.rollbacks, 1);

  const revokedMembership = createEvidenceHarness({ membershipStatus: 'revoked' });
  await assert.rejects(revokedMembership.service.decideEvidenceReview({ authContext: revokedMembership.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 403, code: 'MEMBERSHIP_REVOKED' });

  const nonMember = createEvidenceHarness({ isOrgMember: false });
  await assert.rejects(nonMember.service.decideEvidenceReview({ authContext: nonMember.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 404, code: 'RESOURCE_NOT_FOUND' });

  const otherOrganization = createEvidenceHarness();
  await assert.rejects(otherOrganization.service.decideEvidenceReview({ authContext: otherOrganization.authContext, organizationPublicId: ORG_B, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 404, code: 'RESOURCE_NOT_FOUND' });
  assert.equal(otherOrganization.statements.some(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')), false);

  const suspended = createEvidenceHarness({ orgStatus: 'suspended' });
  await assert.rejects(suspended.service.decideEvidenceReview({ authContext: suspended.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 403, code: 'ORG_SUSPENDED' });

  const staleToken = createEvidenceHarness({ actorTokenVersion: '4', actorDbTokenVersion: '5' });
  await assert.rejects(staleToken.service.decideEvidenceReview({ authContext: staleToken.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 401, code: 'TOKEN_VERSION_STALE' });

  const selfReview = createEvidenceHarness({ actorId: 7, ownerId: 7 });
  await assert.rejects(selfReview.service.decideEvidenceReview({ authContext: selfReview.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { code: 'SELF_VERIFY_FORBIDDEN' });
  assert.equal(selfReview.statements.some(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')), false);
  assert.equal(selfReview.auditEvents.length, 0);

  const ok = createEvidenceHarness();
  const result = await ok.service.decideEvidenceReview({ authContext: ok.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' }, requestId: 'req-dec' });
  assert.equal(result.verificationStatus, 'verified');
  assert.equal(ok.committed, 1);
  assert.equal(ok.coordinatorCalls.length, 1);
  assert.equal(ok.coordinatorCalls[0].actionCode, 'GROWTH_EVIDENCE_APPROVED');
  assert.equal(ok.auditEvents.length, 1);
  assert.equal(ok.auditEvents[0].actorUserId, 9);
  assert.equal(ok.auditEvents[0].organizationId, 3);

  const lockSqls = ok.statements.filter(({ sql }) => /FOR (SHARE|UPDATE)/u.test(sql)).map(({ sql }) => sql);
  assert.match(lockSqls[0], /FROM organizations WHERE.*FOR SHARE/su);
  assert.match(lockSqls[1], /FROM users WHERE.*FOR SHARE/su);
  assert.match(lockSqls[2], /FROM org_memberships WHERE.*FOR SHARE/su);
  assert.match(lockSqls[3], /FROM membership_roles WHERE.*FOR SHARE/su);
  assert.match(lockSqls[4], /FROM skill_evidence se.*FOR UPDATE/su);
  assert.match(lockSqls[5], /FROM cohort_memberships.*FOR SHARE/su);
});

test('handles replay, concurrent duplicates, audit rollback, persistence failure, and 1205 timeout via coordinator', async () => {
  const replay = createEvidenceHarness({ evidenceStatus: 'approved' });
  await assert.rejects(replay.service.decideEvidenceReview({ authContext: replay.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 409 });
  assert.equal(replay.statements.some(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')), false);
  assert.equal(replay.auditEvents.length, 0);

  const needsRevision = createEvidenceHarness({ evidenceStatus: 'needs_revision', activeShareExists: true });
  await assert.rejects(needsRevision.service.decideEvidenceReview({ authContext: needsRevision.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 409 });
  assert.equal(needsRevision.statements.some(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')), false);
  assert.equal(needsRevision.statements.some(({ sql }) => sql.startsWith('UPDATE user_skills')), false);
  assert.equal(needsRevision.auditEvents.length, 0);
  const decisionSql = needsRevision.statements.find(({ sql }) => sql.includes('FROM skill_evidence se') && sql.includes('FOR UPDATE')).sql;
  assert.match(decisionSql, /share\.owner_user_id = se\.owner_user_id/u);
  assert.match(decisionSql, /JOIN users owner ON owner\.id = se\.owner_user_id AND owner\.status = 'active'/u);
  assert.match(decisionSql, /JOIN org_memberships owner_om ON owner_om\.id = share\.org_membership_id AND owner_om\.organization_id = share\.organization_id AND owner_om\.user_id = share\.owner_user_id AND owner_om\.status = 'active'/u);

  const queueCheck = createEvidenceHarness();
  await queueCheck.service.listEvidenceReviewQueue({ authContext: queueCheck.authContext, organizationPublicId: ORG_A });
  const queueSql = queueCheck.statements.find(({ sql }) => sql.includes('FROM membership_scoped_shares share') && sql.includes('JOIN canonical_skills cs')).sql;
  assert.match(queueSql, /se\.review_status = 'pending_review'/u);
  assert.doesNotMatch(queueSql, /needs_revision/u);

  const concurrent = createEvidenceHarness();
  const decide = () => concurrent.service.decideEvidenceReview({ authContext: concurrent.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } });
  const outcomes = await Promise.allSettled([decide(), decide()]);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
  const rejection = outcomes.find(({ status }) => status === 'rejected');
  assert.equal(rejection.reason.statusCode, 409);
  assert.equal(concurrent.statements.filter(({ sql }) => sql.startsWith('INSERT INTO skill_evidence_reviews')).length, 1);
  assert.equal(concurrent.auditEvents.length, 1);

  const auditFail = createEvidenceHarness({ auditFailure: true });
  await assert.rejects(auditFail.service.decideEvidenceReview({ authContext: auditFail.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), /audit failure/u);
  assert.equal(auditFail.rollbacks, 1);
  assert.equal(auditFail.committed, 0);

  const persistFail = createEvidenceHarness({ reviewInsertError: new Error('db write failure') });
  await assert.rejects(persistFail.service.decideEvidenceReview({ authContext: persistFail.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), /db write failure/u);
  assert.equal(persistFail.rollbacks, 1);
  assert.equal(persistFail.committed, 0);
  assert.equal(persistFail.auditEvents.length, 0);

  const lockTimeout = createEvidenceHarness({ reviewInsertError: Object.assign(new Error('Lock wait timeout exceeded'), { errno: 1205 }) });
  await assert.rejects(lockTimeout.service.decideEvidenceReview({ authContext: lockTimeout.authContext, organizationPublicId: ORG_A, evidenceId: '50', payload: { outcome: 'approved' } }), { statusCode: 503, code: 'DB_LOCK_TIMEOUT' });
  assert.equal(lockTimeout.rollbacks, 1);
  assert.equal(lockTimeout.coordinatorCalls.length, 1);
  assert.equal(lockTimeout.auditEvents.length, 0);
});
