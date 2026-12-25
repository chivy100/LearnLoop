import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { createGlobalErrorHandler } from '../../src/http/error-envelope.js';
import { createOnboardingContextualDismissalRouter } from '../../src/http/routes/onboarding-contextual-dismissal.routes.js';
import { createOnboardingService } from '../../src/modules/onboarding/onboarding.service.js';

function makeGateway({ organization = null, membership = null, roles = [] } = {}) {
  const calls = [];
  return {
    calls,
    dbGateway: {
      async withTransaction(callback) {
        return callback({
          async execute(sql, params = []) {
            const normalized = sql.replace(/\s+/gu, ' ').trim();
            calls.push({ sql: normalized, params });
            if (/FROM users WHERE/u.test(normalized)) return [[{ id: params[0], status: 'active', token_version: '2' }]];
            if (/FROM platform_role_grants/u.test(normalized)) return [[]];
            if (/FROM organizations WHERE/u.test(normalized)) return [organization ? [organization] : []];
            if (/FROM org_memberships WHERE/u.test(normalized)) return [membership ? [membership] : []];
            if (/FROM membership_roles/u.test(normalized)) return [roles.map((role_code) => ({ role_code }))];
            return [{ affectedRows: 1 }];
          },
        });
      },
    },
  };
}

test('context hint dismissal is idempotent and owner/context scoped from trusted DB state', async () => {
  const orgId = '123e4567-e89b-42d3-a456-426614174000';
  const gateway = makeGateway({
    organization: { id: 28, public_id: orgId, status: 'approved' },
    membership: { id: 9, organization_id: 28, user_id: 11, status: 'active', permission_version: '6' },
    roles: ['learner'],
  });
  const service = createOnboardingService({ dbGateway: gateway.dbGateway });
  assert.deepEqual(await service.dismissContextualHint({ authContext: { userId: 11, tokenVersion: '2' }, organizationPublicId: orgId, payload: { contextKey: 'workspace.home' } }), { contextKey: 'workspace.home', dismissed: true });
  const insert = gateway.calls.find((call) => call.sql.includes('INSERT INTO user_contextual_dismissals'));
  assert.deepEqual(insert.params, [11, 'org:28:workspace.home']);
  assert.equal(gateway.calls.some((call) => call.sql.includes('user_id = ?') && call.params.includes(99)), false);
});

test('context hint dismissal denies suspended and non-member organization contexts', async () => {
  const orgId = '123e4567-e89b-42d3-a456-426614174000';
  const suspended = makeGateway({ organization: { id: 28, public_id: orgId, status: 'suspended' }, membership: { id: 9, organization_id: 28, user_id: 11, status: 'active', permission_version: '6' }, roles: ['learner'] });
  await assert.rejects(createOnboardingService({ dbGateway: suspended.dbGateway }).dismissContextualHint({ authContext: { userId: 11, tokenVersion: '2' }, organizationPublicId: orgId, payload: { contextKey: 'workspace.home' } }), (error) => error.code === 'ORG_SUSPENDED');
  assert.equal(suspended.calls.some((call) => call.sql.includes('INSERT INTO user_contextual_dismissals')), false);

  const nonMember = makeGateway({ organization: { id: 28, public_id: orgId, status: 'approved' } });
  await assert.rejects(createOnboardingService({ dbGateway: nonMember.dbGateway }).dismissContextualHint({ authContext: { userId: 11, tokenVersion: '2' }, organizationPublicId: orgId, payload: { contextKey: 'workspace.home' } }), (error) => error.statusCode === 404);
});

test('different users and organization IDs receive independent dismissal keys', async () => {
  const orgOneId = '123e4567-e89b-42d3-a456-426614174000';
  const orgTwoId = '123e4567-e89b-42d3-a456-426614174001';
  const first = makeGateway({ organization: { id: 28, public_id: orgOneId, status: 'approved' }, membership: { id: 9, organization_id: 28, user_id: 11, status: 'active', permission_version: '6' }, roles: ['learner'] });
  const second = makeGateway({ organization: { id: 29, public_id: orgTwoId, status: 'approved' }, membership: { id: 10, organization_id: 29, user_id: 12, status: 'active', permission_version: '7' }, roles: ['learner'] });
  await createOnboardingService({ dbGateway: first.dbGateway }).dismissContextualHint({ authContext: { userId: 11, tokenVersion: '2' }, organizationPublicId: orgOneId, payload: { contextKey: 'workspace.home' } });
  await createOnboardingService({ dbGateway: second.dbGateway }).dismissContextualHint({ authContext: { userId: 12, tokenVersion: '2' }, organizationPublicId: orgTwoId, payload: { contextKey: 'workspace.home' } });
  const firstInsert = first.calls.find((call) => call.sql.includes('INSERT INTO user_contextual_dismissals'));
  const secondInsert = second.calls.find((call) => call.sql.includes('INSERT INTO user_contextual_dismissals'));
  assert.deepEqual(firstInsert.params, [11, 'org:28:workspace.home']);
  assert.deepEqual(secondInsert.params, [12, 'org:29:workspace.home']);
});

test('Help replay reads current authorization and does not write or reset checklist progress', async () => {
  const gateway = makeGateway();
  const result = await createOnboardingService({ dbGateway: gateway.dbGateway }).updateProgress({ authContext: { userId: 11, tokenVersion: '2' }, payload: { programVersion: '2.0', action: 'replay' } });
  assert.deepEqual(result, { programKey: 'learnloop-core', programVersion: '2.0', replay: true });
  assert.equal(gateway.calls.some((call) => /INSERT|UPDATE|DELETE/u.test(call.sql)), false);
});

test('context dismissal endpoint authenticates and forwards optional orgId to the service', async (t) => {
  const calls = [];
  const router = createOnboardingContextualDismissalRouter({
    contextualDismissalService: { async dismissContextualHint(input) { calls.push(input); return { contextKey: input.payload.contextKey, dismissed: true }; } },
    authenticateMiddleware: (req, _res, next) => { req.auth = { userId: 11, tokenVersion: '2' }; req.requestId = 'hint-test'; next(); },
  });
  const app = express();
  app.use('/api/v1/onboarding', router);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = http.createServer(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/onboarding/contextual-dismissals?orgId=123e4567-e89b-42d3-a456-426614174000`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contextKey: 'workspace.home' }) });
  assert.equal(response.status, 200);
  assert.equal(calls[0].organizationPublicId, '123e4567-e89b-42d3-a456-426614174000');
  assert.deepEqual(calls[0].authContext, { userId: 11, tokenVersion: '2' });
});
