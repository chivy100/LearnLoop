import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAuditViewerRouter } from '../../src/modules/trust-governance/audit-viewer.routes.js';
import { createGlobalErrorHandler, notFoundHandler } from '../../src/http/error-handler.js';

const ORG = '11111111-1111-4111-8111-111111111111';

async function withServer(run) {
  const calls = [];
  const app = express();
  const auth = (req, _res, next) => { req.auth = { userId: 3, tokenVersion: '4', platformRoles: ['platform_admin'] }; next(); };
  const auditQueryService = {
    async listOrganization(input) { calls.push(['org', input]); return { items: [{ auditId: '1', actionType: 'ORG_MEMBER_DIRECT_ASSIGNMENT', targetType: 'membership', outcome: 'success', createdAt: '2026-12-21T09:00:00.000Z' }], pagination: { limit: input.limit, offset: input.offset, total: 1 } }; },
    async listPlatform(input) { calls.push(['platform', input]); return { items: [], pagination: { limit: input.limit, offset: input.offset, total: 0 } }; },
  };
  app.use('/api/v1/orgs', createAuditViewerRouter({ auditQueryService, authenticateMiddleware: auth, scope: 'organization' }));
  app.use('/api/v1/platform-admin', createAuditViewerRouter({ auditQueryService, authenticateMiddleware: auth, scope: 'platform' }));
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  try { await run(`http://127.0.0.1:${server.address().port}`, calls); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('routes map Org and Platform audit paths to scoped read services', async () => {
  await withServer(async (base, calls) => {
    const org = await fetch(`${base}/api/v1/orgs/${ORG}/audit-logs?dateFrom=2026-12-01&limit=100&offset=20`);
    assert.equal(org.status, 200);
    const body = await org.json();
    assert.equal(body.data[0].actionType, 'ORG_MEMBER_DIRECT_ASSIGNMENT');
    assert.deepEqual(body.pagination, { limit: 100, offset: 20, total: 1 });
    const platform = await fetch(`${base}/api/v1/platform-admin/audit-logs?outcome=denied`);
    assert.equal(platform.status, 200);
    assert.deepEqual(calls.map(([name]) => name), ['org', 'platform']);
    assert.equal(calls[0][1].orgPublicId, ORG);
    assert.equal(calls[0][1].authContext.userId, 3);
  });
});

test('routes reject invalid organization IDs and unapproved query fields before service call', async () => {
  await withServer(async (base, calls) => {
    assert.equal((await fetch(`${base}/api/v1/orgs/not-a-uuid/audit-logs`)).status, 404);
    assert.equal((await fetch(`${base}/api/v1/platform-admin/audit-logs?actorId=3`)).status, 422);
    assert.equal(calls.length, 0);
  });
});

test('platform route forwards support actionType filters', async () => {
  await withServer(async (base, calls) => {
    for (const actionType of ['SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS', 'SUPPORT_AUDIENCE_NARROWED']) {
      const response = await fetch(`${base}/api/v1/platform-admin/audit-logs?actionType=${actionType}`);
      assert.equal(response.status, 200);
    }
    assert.deepEqual(calls.map(([scope, input]) => [scope, input.actionType]), [
      ['platform', 'SUPPORT_EXCEPTIONAL_IDENTITY_ACCESS'],
      ['platform', 'SUPPORT_AUDIENCE_NARROWED'],
    ]);
  });
});
