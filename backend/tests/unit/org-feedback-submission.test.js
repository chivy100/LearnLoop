import { createSenderRefFactory } from '../../src/modules/support/sender-ref.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createOrgFeedbackRouter } from '../../src/modules/support/org-feedback.routes.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { parseOrgFeedbackSubmission } from '../../src/modules/support/feedback-submission.schemas.js';
import { createOrgFeedbackSubmissionService } from '../../src/modules/support/feedback-submission.service.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';
const FEEDBACK_ID = '44444444-4444-4444-8444-444444444444';
const CASE_ID = '55555555-5555-4555-8555-555555555555';
const payload = {
  audienceScope: 'anonymous_mode',
  targetRecipientId: TARGET_ID,
  topic: 'Support request',
  body: 'I need help with a course topic.',
  disclosureConfirmed: true,
};

function createFeedbackHarness({ actorRoles = ['learner'], targetRoles = ['instructor'], orgStatus = 'approved', targetActive = true, targetMembershipStatus = 'active', targetMembershipOrgId = 20, failAudit = false } = {}) {
  const state = {
    organization: { id: 20, public_id: ORG_ID, status: orgStatus },
    users: [
      { id: 1, public_id: 'actor-public', status: 'active', token_version: '2' },
      { id: 2, public_id: TARGET_ID, status: targetActive ? 'active' : 'suspended', token_version: '1' },
    ],
    memberships: [
      { id: 10, user_id: 1, organization_id: 20, status: 'active', permission_version: '3' },
      { id: 11, user_id: 2, organization_id: targetMembershipOrgId, status: targetMembershipStatus, permission_version: '1' },
    ],
    roles: actorRoles.map((role_code, index) => ({ id: index + 30, org_membership_id: 10, role_code, status: 'active' })),
    feedback: [],
    linkages: [],
    senderRefs: [],
    cases: [],
    history: [],
    audit: [],
    sql: [],
    commits: 0,
    rollbacks: 0,
    nextFeedbackId: 100,
    nextCaseId: 200,
  };
  for (const [index, role_code] of targetRoles.entries()) {
    state.roles.push({ id: 60 + index, org_membership_id: 11, role_code, status: 'active' });
  }

  async function execute(sql, params = []) {
    const normalized = sql.replace(/\s+/gu, ' ').trim();
    state.sql.push({ sql: normalized, params });
    if (normalized.startsWith('SELECT id, public_id, status FROM organizations WHERE public_id')) {
      return [[...(state.organization.public_id === params[0] ? [state.organization] : [])]];
    }
    if (normalized.startsWith('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id =')) {
      return [[...state.users.filter((row) => String(row.id) === String(params[0]))]];
    }
    if (normalized.startsWith('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? LIMIT 1')) {
      return [[...state.memberships.filter((row) => String(row.organization_id) === String(params[0]) && String(row.user_id) === String(params[1]))]];
    }
    if (normalized.startsWith("SELECT org_membership_id, role_code FROM membership_roles WHERE org_membership_id IN (")) {
      const ids = params.map(String);
      return [[...state.roles.filter((row) => ids.includes(String(row.org_membership_id)) && row.status === 'active')]];
    }
    if (normalized.startsWith("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active'")) {
      return [[...state.roles.filter((row) => String(row.org_membership_id) === String(params[0]) && row.status === 'active')]];
    }
    if (normalized.startsWith("SELECT id FROM users WHERE public_id = ? AND status = 'active'")) {
      const user = state.users.find((row) => row.public_id === params[0] && row.status === 'active');
      return [[...(user ? [{ id: user.id }] : [])]];
    }
    if (normalized.startsWith('SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR SHARE')) {
      return [[...(String(state.organization.id) === String(params[0]) && state.organization.public_id === params[1] ? [state.organization] : [])]];
    }
    if (normalized.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN')) {
      const ids = params.map(String);
      return [[...state.users.filter((row) => ids.includes(String(row.id))).sort((left, right) => left.id - right.id)]];
    }
    if (normalized.startsWith('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? AND user_id IN')) {
      const [organizationId, ...ids] = params.map(String);
      return [[...state.memberships.filter((row) => String(row.organization_id) === organizationId && ids.includes(String(row.user_id))).sort((left, right) => left.id - right.id)]];
    }
    if (normalized.startsWith("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active' ORDER BY role_code ASC FOR SHARE")) {
      return [[...state.roles.filter((row) => String(row.org_membership_id) === String(params[0]) && row.status === 'active')]];
    }
    if (normalized.startsWith('SELECT CAST(c.id AS CHAR) AS cohortId')) return [state.cohorts ?? []];
    if (normalized.startsWith('INSERT INTO feedback_submissions')) {
      const row = { id: state.nextFeedbackId++, params };
      state.feedback.push(row);
      return [{ insertId: row.id, affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO feedback_restricted_linkages')) {
      state.linkages.push(params);
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO feedback_sender_refs')) {
      state.senderRefs.push(params);
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO support_cases')) {
      const row = { id: state.nextCaseId++, params };
      state.cases.push(row);
      return [{ insertId: row.id, affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO case_status_history')) {
      state.history.push(params);
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO support_sender_events')) {
      if (failAudit) throw new Error('mock audit storage failure');
      state.audit.push(params);
      return [{ insertId: state.audit.length, affectedRows: 1 }];
    }
    throw new Error(`Unexpected test SQL: ${normalized}`);
  }

  const dbGateway = {
    async withTransaction(callback) {
      const snapshot = structuredClone({
        feedback: state.feedback,
        linkages: state.linkages,
        senderRefs: state.senderRefs,
        cases: state.cases,
        history: state.history,
        audit: state.audit,
      });
      try {
        const result = await callback({ execute });
        state.commits += 1;
        return result;
      } catch (error) {
        Object.assign(state, snapshot);
        state.rollbacks += 1;
        throw error;
      }
    },
  };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter: createAuditWriter(), policyEvaluator: evaluateAuthorization });
  const service = createOrgFeedbackSubmissionService({
    coordinator,
    senderRef: createSenderRefFactory('k'.repeat(43)),
    makeUuid: (() => {
      const ids = [FEEDBACK_ID, CASE_ID];
      return () => ids.shift();
    })(),
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });
  return { service, state };
}

test('[UNIT] Org feedback accepts only an explicit individual-recipient scope and disclosure', () => {
  assert.deepEqual(parseOrgFeedbackSubmission(payload), {
    audienceScope: 'anonymous_mode',
    targetRecipientPublicId: TARGET_ID,
    topic: 'Support request',
    body: payload.body,
    cohortId: null,
  });
  assert.equal(parseOrgFeedbackSubmission({ ...payload, cohortId: '12' }).cohortId, '12');
  assert.equal(parseOrgFeedbackSubmission({ ...payload, cohortId: null }).targetRecipientPublicId, TARGET_ID);
  for (const invalidPayload of [
    { ...payload, disclosureConfirmed: false },
    { ...payload, audienceScope: 'public_in_group' },
    { ...payload, audienceScope: 'private_to_recipient' },
    { ...payload, targetRecipientId: 'not-a-uuid' },
    { ...payload, body: '   ' },
    { ...payload, cohortId: 17 },
    { ...payload, rawSenderId: 1 },
  ]) {
    assert.throws(() => parseOrgFeedbackSubmission(invalidPayload), (error) => error instanceof AppError && error.statusCode === 422);
  }
});

test('[UNIT/MOCK] Org learner submission atomically persists zero-sender feedback, restricted linkage, initial case/history, and metadata-only audit', async () => {
  const { service, state } = createFeedbackHarness();
  const result = await service.submit({
    authContext: { userId: 1, tokenVersion: '2' },
    organizationPublicId: ORG_ID,
    payload,
    requestId: REQUEST_ID,
  });
  assert.equal(result.statusCode, 201);
  assert.deepEqual(result.data, { caseRef: CASE_ID, status: 'received' });
  assert.equal(state.feedback.length, 1);
  assert.equal(state.linkages.length, 1);
  assert.equal(state.cases.length, 1);
  assert.equal(state.history.length, 1);
  assert.equal(state.audit.length, 1);
  const insert = state.sql.find((entry) => entry.sql.startsWith('INSERT INTO feedback_submissions'));
  assert.match(insert.sql, /target_recipient_user_id/iu);
  assert.match(insert.sql, /organization_id, cohort_id, study_group_id/iu);
  // The class is chosen before the insert: none here, and never picked by the insert itself.
  assert.doesNotMatch(insert.sql, /cohort_memberships/iu);
  assert.equal(insert.params[2], null);
  assert.equal(state.sql.some((entry) => /COUNT\s*\(/iu.test(entry.sql)), false, 'individual case delivery must not depend on aggregate cohort thresholds');
  assert.doesNotMatch(insert.sql, /sender_user_id/iu);
  assert.equal(insert.params[4], 'anonymous_mode');
  assert.equal(insert.params[6], payload.body);
  assert.equal(insert.params[7], '2026-12');
  assert.equal(state.linkages[0][1], 1);
  assert.equal(state.senderRefs[0][1].length, 32);
  // Neither the history row nor the audit row names the sender next to the case.
  assert.deepEqual(state.history[0], [state.cases[0].id]);
  // organization, action, outcome: no actor, no case, and nothing in audit_logs.
  assert.equal(state.audit[0].length, 3);
  assert.deepEqual(state.audit[0].slice(1), ['SUPPORT_FEEDBACK_SUBMITTED', 'success']);
  assert.equal(state.sql.some((entry) => entry.sql.startsWith('INSERT INTO audit_logs')), false);
  const orgLock = state.sql.findIndex((entry) => entry.sql.includes('FROM organizations WHERE id = ? AND public_id = ? FOR SHARE'));
  const userLock = state.sql.findIndex((entry) => entry.sql.includes('FROM users WHERE id IN') && entry.sql.endsWith('FOR SHARE'));
  const membershipLock = state.sql.findIndex((entry) => entry.sql.includes('FROM org_memberships WHERE organization_id = ? AND user_id IN') && entry.sql.endsWith('FOR SHARE'));
  const roleLock = state.sql.findIndex((entry) => entry.sql.includes('FROM membership_roles WHERE org_membership_id IN (') && entry.sql.endsWith('FOR SHARE'));
  const feedbackWrite = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO feedback_submissions'));
  const auditWrite = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO support_sender_events'));
  assert.ok(orgLock < userLock && userLock < membershipLock && membershipLock < roleLock);
  assert.ok(roleLock < feedbackWrite && feedbackWrite < auditWrite);
  assert.equal(state.commits, 1);
});

test('[UNIT/MOCK] Only an active in-org Learner can submit and suspended org is denied', async () => {
  const noLearner = createFeedbackHarness({ actorRoles: ['instructor'] });
  await assert.rejects(
    noLearner.service.submit({ authContext: { userId: 1, tokenVersion: '2' }, organizationPublicId: ORG_ID, payload, requestId: REQUEST_ID }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.equal(noLearner.state.feedback.length, 0);

  const suspended = createFeedbackHarness({ orgStatus: 'suspended' });
  await assert.rejects(
    suspended.service.submit({ authContext: { userId: 1, tokenVersion: '2' }, organizationPublicId: ORG_ID, payload, requestId: REQUEST_ID }),
    (error) => error instanceof AppError && error.code === 'ORG_SUSPENDED',
  );
  assert.equal(suspended.state.feedback.length, 0);
});

test('[UNIT/MOCK] Recipient must be active and an active member of the same organization', async () => {
  for (const options of [
    { targetActive: false },
    { targetMembershipStatus: 'revoked' },
    { targetMembershipOrgId: 99 },
    { targetRoles: ['learner'] },
    { targetRoles: ['employer'] },
  ]) {
    const { service, state } = createFeedbackHarness(options);
    await assert.rejects(
      service.submit({ authContext: { userId: 1, tokenVersion: '2' }, organizationPublicId: ORG_ID, payload, requestId: REQUEST_ID }),
      (error) => error instanceof AppError && error.code === 'INVALID_FEEDBACK_RECIPIENT',
    );
    assert.equal(state.feedback.length, 0);
  }
});

test('[UNIT/MOCK] Audit failure rolls back the submission, linkage, case, and initial history', async () => {
  const { service, state } = createFeedbackHarness({ failAudit: true });
  await assert.rejects(
    service.submit({ authContext: { userId: 1, tokenVersion: '2' }, organizationPublicId: ORG_ID, payload, requestId: REQUEST_ID }),
    /mock audit storage failure/u,
  );
  assert.equal(state.feedback.length, 0);
  assert.equal(state.linkages.length, 0);
  assert.equal(state.cases.length, 0);
  assert.equal(state.history.length, 0);
  assert.equal(state.audit.length, 0);
  assert.equal(state.rollbacks, 1);
});

test('[MOCK HTTP] route authenticates before submitting feedback through the service', async (t) => {
  const calls = [];
  const service = {
    async submit(input) {
      calls.push('submit');
      assert.equal(input.organizationPublicId, ORG_ID);
      assert.deepEqual(input.payload, payload);
      return { statusCode: 201, data: { caseRef: CASE_ID, status: 'received' } };
    },
  };
  const router = createOrgFeedbackRouter({
    feedbackService: service,
    authenticateMiddleware: (req, _res, next) => { calls.push('authn'); req.auth = { userId: 1, tokenVersion: '2' }; req.requestId = REQUEST_ID; next(); },
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });
  const app = express();
  app.use(express.json({ type: (req) => !(/^\/api\/v1\/orgs\/[^/]+\/feedback\/?$/u.test(req.path)) }));
  app.use('/api/v1/orgs', router);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = http.createServer(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/orgs/${ORG_ID}/feedback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(response.status, 201);
  assert.deepEqual(calls, ['authn', 'submit']);
  assert.deepEqual((await response.json()).data, { caseRef: CASE_ID, status: 'received' });
});
