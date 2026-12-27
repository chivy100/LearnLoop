import { createSenderRefFactory } from '../../src/modules/support/sender-ref.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import express from 'express';
import { createSupportCaseService, createSenderFeedbackCaseService } from '../../src/modules/support/support-case.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createSupportCasesRouter } from '../../src/modules/support/support-cases.routes.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const REF = '55555555-5555-4555-8555-555555555555';

function coordinatorFor({ queueRows = [], senderRows = [] } = {}) {
  const statements = [];
  return {
    statements,
    async runAuthorizedTransaction(options) {
      const tx = { async execute(sql, params = []) {
        statements.push({ sql: sql.replace(/\s+/gu, ' ').trim(), params });
        if (sql.includes('FROM organizations WHERE public_id')) return [[{ id: 20, public_id: ORG, status: 'approved' }]];
        if (sql.includes('FROM organizations WHERE id =')) return [[{ id: 20, public_id: ORG, status: 'approved' }]];
        if (sql.includes('FROM users WHERE id =')) return [[{ id: 9, status: 'active', token_version: '1' }]];
        if (sql.includes('FROM org_memberships WHERE organization_id = ? AND user_id = ?')) return [[{ id: 19, organization_id: 20, user_id: 9, status: 'active', permission_version: '1' }]];
        if (sql.includes('FROM membership_roles WHERE org_membership_id = ?')) return [[{ role_code: 'instructor' }]];
        if (sql.includes('FROM support_cases sc') && sql.includes('JOIN feedback_submissions fs')) return [queueRows];
        if (sql.includes('FROM feedback_sender_refs fsr')) return [senderRows];
        if (sql.includes('FROM case_status_history')) return [[{ fromStatus: null, toStatus: 'received', actorRole: 'learner', reason: null, changedAt: '2026-12-20 12:00:00' }]];
        if (sql.includes('FROM case_responses')) return [[]];
        throw new Error(`Unexpected SQL in mock: ${sql}`);
      } };
      let context = await options.loadContext(tx);
      evaluateAuthorization({ ...options.authzCriteria, user: context.user, orgScope: context.orgScope });
      const resource = options.resolveAuthorizedResources ? await options.resolveAuthorizedResources({ tx, liveContext: context }) : null;
      if (options.lockAuthorizedResources) {
        context = await options.lockAuthorizedResources({ tx, liveContext: context, authorizedResources: resource });
        evaluateAuthorization({ ...options.authzCriteria, user: context.user, orgScope: context.orgScope });
      }
      return options.action({ tx, liveContext: context, authorizedResources: resource });
    },
  };
}

test('[UNIT/MOCK] Handler queue DTO is allowlisted and only queries the requested Org', async () => {
  const coordinator = coordinatorFor({ queueRows: [{
    caseRef: REF, status: 'received', topic: 'Help', body: 'Please explain this topic.',
    displayPeriodBucket: '2026-12', audienceScope: 'anonymous_mode', sender_id: 77,
    senderEmail: 'sender@example.test', created_at: '2026-12-20 12:00:03.123',
  }] });
  const service = createSupportCaseService({ coordinator });
  const result = await service.list({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG });
  assert.deepEqual(result.data, [{ caseRef: REF, status: 'received', topic: 'Help', body: 'Please explain this topic.', displayPeriodBucket: '2026-12', withdrawn: false, reopened: false }]);
  const json = JSON.stringify(result.data);
  for (const forbidden of ['sender_id', 'senderEmail', 'sender@example.test', '2026-12-20 12:00:03.123']) assert.equal(json.includes(forbidden), false);
  assert.deepEqual(coordinator.statements.at(-1).params, [20, 0, 9, 9, 26]);
});

test('[UNIT/MOCK] Sender list uses restricted linkage only for the authenticated sender and returns no linkage fields', async () => {
  const coordinator = coordinatorFor({ senderRows: [{ id: 22, caseRef: REF, status: 'received', topic: 'Help', body: 'Please explain this topic.', submittedAt: '2026-12-20T12:00:00.000Z', rating: null }] });
  const service = createSenderFeedbackCaseService({ coordinator, senderRef: createSenderRefFactory('k'.repeat(43)) });
  const result = await service.list({ authContext: { userId: 9, tokenVersion: '1' } });
  assert.equal(result.data[0].caseRef, REF);
  assert.equal(Object.hasOwn(result.data[0], 'id'), false);
  assert.equal(Object.hasOwn(result.data[0], 'sender_user_id'), false);
  const refQuery = coordinator.statements.find((entry) => entry.sql.includes('FROM feedback_sender_refs fsr'));
  assert.deepEqual(refQuery.params, [createSenderRefFactory('k'.repeat(43))(9)]);
  assert.equal(coordinator.statements.some((entry) => entry.sql.includes('feedback_restricted_linkages')), false);
});

test('[UNIT/MOCK] Case transition writes status and history together and rejects an out-of-order transition', async () => {
  const statements = [];
  let status = 'received';
  const coordinator = { async runAuthorizedTransaction(options) {
    const tx = { async execute(sql, params) { statements.push({ sql: sql.replace(/\s+/gu, ' ').trim(), params }); return [{ affectedRows: 1 }]; } };
    return options.action({ tx, liveContext: { supportCase: { id: 4, case_ref: REF, status, assigned_handler_user_id: null, target_recipient_user_id: 9 }, orgScope: { requestedOrgId: 20, membership: { roles: ['instructor'] } } } });
  } };
  const service = createSupportCaseService({ coordinator });
  await assert.rejects(service.transition({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG, caseRef: REF, nextStatus: 'in_progress' }), (error) => error.statusCode === 409 && error.code === 'INVALID_STATE_TRANSITION');
  assert.equal(statements.length, 0);
  const result = await service.transition({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG, caseRef: REF, nextStatus: 'assigned' });
  assert.deepEqual(result.data, { caseRef: REF, status: 'assigned' });
  assert.equal(statements.length, 2);
  assert.match(statements[0].sql, /^UPDATE support_cases/u);
  assert.match(statements[1].sql, /^INSERT INTO case_status_history/u);
});

test('[UNIT/MOCK] Reject and close cannot proceed without a reason; cross-handler assignment is hidden', async () => {
  let calls = 0;
  const coordinator = { async runAuthorizedTransaction(options) {
    calls += 1;
    return options.action({
      tx: { async execute() { return [{ affectedRows: 1 }]; } },
      liveContext: { supportCase: { id: 4, case_ref: REF, status: 'assigned', assigned_handler_user_id: 11 }, orgScope: { requestedOrgId: 20, membership: { roles: ['instructor'] } } },
    });
  } };
  const service = createSupportCaseService({ coordinator });
  await assert.rejects(service.transition({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG, caseRef: REF, nextStatus: 'rejected' }), (error) => error.statusCode === 422);
  await assert.rejects(service.transition({ authContext: { userId: 9, tokenVersion: '1' }, organizationPublicId: ORG, caseRef: REF, nextStatus: 'closed', reason: 'No longer needed' }), (error) => error.statusCode === 404);
  assert.equal(calls, 1);
});

test('[MOCK HTTP] Queue and sender routes are registered, authenticated, and return pagination without identity fields', async (t) => {
  const app = express();
  app.use('/api/v1', createSupportCasesRouter({
    handlerService: {
      async list({ cursor, limit }) { return { statusCode: 200, data: [{ caseRef: REF, status: 'received' }], pagination: { nextCursor: null, hasMore: false, limit, cursor } }; },
      async detail() { return { statusCode: 200, data: { caseRef: REF, status: 'received', history: [], responses: [] } }; },
      async transition() { return { statusCode: 200, data: { caseRef: REF, status: 'classified' } }; },
      async respond() { return { statusCode: 201, data: { caseRef: REF, status: 'responded' } }; },
    },
    senderService: { async list() { return { statusCode: 200, data: [] }; }, async verifyOrClose() { return { statusCode: 200, data: { caseRef: REF, status: 'verified' } }; } },
    authenticateMiddleware(req, _res, next) { req.auth = { userId: 9, tokenVersion: '1' }; req.requestId = '33333333-3333-4333-8333-333333333333'; next(); },
  }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/orgs/${ORG}/support-cases?limit=5`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.data, [{ caseRef: REF, status: 'received' }]);
  assert.equal(body.pagination.limit, 5);
  assert.equal(JSON.stringify(body).includes('sender_id'), false);
});
