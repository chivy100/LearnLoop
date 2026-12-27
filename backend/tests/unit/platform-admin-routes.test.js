import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createPlatformAdminIpPreParserMiddleware, createPlatformAdminRouter } from '../../src/modules/trust-governance/platform-admin.routes.js';
import { createFoundationApp } from '../../src/http/app.js';
import { createGlobalErrorHandler, jsonParseErrorMapper, notFoundHandler } from '../../src/http/error-handler.js';

const ORG = '33333333-3333-4333-8333-333333333333';
const USER = '22222222-2222-4222-8222-222222222222';

async function withServer(run) {
  const calls = [];
  const app = express();
  const ipLimiter = (_req, _res, next) => next();
  const actorLimiter = (_req, _res, next) => next();
  const auth = (req, _res, next) => { req.auth = { userId: 1, tokenVersion: '3', platformRoles: ['platform_admin'] }; next(); };
  const reads = {
    async listOrganizations() { return { items: [{ organizationPublicId: ORG, name: 'Example', status: 'approved', createdAt: '2026-12-01T00:00:00.000Z', activeOrgAdminCount: 1 }], pagination: { limit: 20, offset: 0, total: 1 } }; },
    async listUsers() { return { items: [{ userPublicId: USER, displayName: 'Example User', email: 'user@example.test', emailVerified: true, status: 'active', platformRoles: ['platform_admin'], createdAt: '2026-12-01T00:00:00.000Z' }], pagination: { limit: 20, offset: 0, total: 1 } }; },
  };
  const org = {
    createDraft: async (input) => { calls.push(['createDraft', input]); return { statusCode: 201, data: { organizationId: ORG, status: 'draft' } }; },
    setStatus: async (input) => { calls.push(['setStatus', input]); return { statusCode: 200, data: { organizationId: ORG, status: input.status } }; },
    assignOrgAdmin: async (input) => { calls.push(['assignOrgAdmin', input]); return { statusCode: 200, data: { roleCode: 'ORG_ADMIN' } }; },
  };
  const moderator = {
    grantModerator: async (input) => { calls.push(['grantModerator', input]); return { statusCode: 200, data: { roleCode: 'PLATFORM_MODERATOR', status: 'active' } }; },
    revokeModerator: async (input) => { calls.push(['revokeModerator', input]); return { statusCode: 200, data: { roleCode: 'PLATFORM_MODERATOR', status: 'revoked' } }; },
  };
  const accountLifecycle = {
    changeStatus: async (input) => { calls.push(['changeStatus', input]); return { statusCode: 200, data: { userId: USER, status: input.status } }; },
    requestClosure: async (input) => { calls.push(['requestClosure', input]); return { statusCode: 201, data: { requestId: ORG, status: 'pending' } }; },
    decideClosure: async (input) => { calls.push(['decideClosure', input]); return { statusCode: 200, data: { requestId: ORG, status: 'approved' } }; },
    previewClosure: async (input) => { calls.push(['previewClosure', input]); return { groups: [], organizations: [] }; },
  };
  app.use('/api/v1/admin', createPlatformAdminIpPreParserMiddleware({ platformAdminIpLimiter: ipLimiter }));
  app.use('/api/v1/admin', createPlatformAdminRouter({ platformModeratorService: moderator, platformOrganizationService: org, platformAdminReadService: reads, accountLifecycleService: accountLifecycle, authenticateMiddleware: auth, platformAdminIpLimiter: ipLimiter, platformAdminActorLimiter: actorLimiter, jsonBodyLimit: '32kb' }));
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try { await run(`http://127.0.0.1:${server.address().port}`, calls); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('route integration maps org draft and transition requests to standard envelopes', async () => {
  await withServer(async (base, calls) => {
    const create = await fetch(`${base}/api/v1/admin/orgs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Example', stepUpPassword: 'safe-test-value' }) });
    assert.equal(create.status, 201);
    assert.deepEqual((await create.json()).data, { organizationId: ORG, status: 'draft' });
    const update = await fetch(`${base}/api/v1/admin/orgs/${ORG}/status`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'approved', reason: 'Verified org admin', stepUpPassword: 'safe-test-value' }) });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).data.status, 'approved');
    assert.equal(calls[0][1].authContext.userId, 1);
    assert.equal(calls[1][1].organizationPublicId, ORG);
  });
});

test('route integration maps org-admin assignment and moderator grant/revoke', async () => {
  await withServer(async (base, calls) => {
    const assign = await fetch(`${base}/api/v1/admin/orgs/${ORG}/org-admins`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: USER, stepUpPassword: 'safe-test-value' }) });
    assert.equal(assign.status, 200);
    const grant = await fetch(`${base}/api/v1/admin/users/${USER}/platform-roles`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant', roleCode: 'PLATFORM_MODERATOR', reason: 'Assigned platform queue', stepUpPassword: 'safe-test-value' }) });
    assert.equal(grant.status, 200);
    const revoke = await fetch(`${base}/api/v1/admin/users/${USER}/platform-roles`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'revoke', roleCode: 'PLATFORM_MODERATOR', reason: 'Role no longer needed', stepUpPassword: 'safe-test-value' }) });
    assert.equal(revoke.status, 200);
    assert.deepEqual(calls.map(([name]) => name), ['assignOrgAdmin', 'grantModerator', 'revokeModerator']);
    assert.equal(calls[0][1].targetUserPublicId, USER);
  });
});

test('route integration maps Platform Admin account status changes', async () => {
  await withServer(async (base, calls) => {
    const response = await fetch(`${base}/api/v1/admin/users/${USER}/status`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'suspended', reason: 'Security review', stepUpPassword: 'safe-test-value' }) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.status, 'suspended');
    assert.deepEqual(calls.map(([name]) => name), ['changeStatus']);
    assert.equal(calls[0][1].authContext.userId, 1);
  });
});

test('routes reject extra fields and malformed identifiers before service invocation', async () => {
  await withServer(async (base, calls) => {
    const response = await fetch(`${base}/api/v1/admin/users/not-a-uuid/platform-roles`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant', roleCode: 'PLATFORM_MODERATOR', reason: 'ok', stepUpPassword: 'x', targetUserId: USER }) });
    assert.equal(response.status, 404);
    assert.equal(calls.length, 0);
  });
});

test('Platform Admin router fails closed without a limiter', () => {
  assert.throws(() => createPlatformAdminRouter({
    platformModeratorService: { grantModerator() {}, revokeModerator() {} },
    platformOrganizationService: { createDraft() {}, setStatus() {}, assignOrgAdmin() {} },
    accountLifecycleService: { changeStatus() {} },
    authenticateMiddleware: (_req, _res, next) => next(),
    platformAdminReadService: { listOrganizations() {}, listUsers() {} },
  }), /approved IP and actor limiters/u);
});

test('GET list routes call only the approved read service and return pagination', async () => {
  await withServer(async (base) => {
    const orgs = await fetch(`${base}/api/v1/admin/orgs?search=example&sort=name&limit=20`);
    assert.equal(orgs.status, 200);
    const orgBody = await orgs.json();
    assert.equal(orgBody.data[0].activeOrgAdminCount, 1);
    assert.deepEqual(orgBody.pagination, { limit: 20, offset: 0, total: 1 });
    const users = await fetch(`${base}/api/v1/admin/users?platformRole=platform_admin&emailVerified=true`);
    assert.equal(users.status, 200);
    assert.deepEqual((await users.json()).data[0].platformRoles, ['platform_admin']);
  });
});

test('list routes reject unapproved query fields and invalid sort values', async () => {
  await withServer(async (base, calls) => {
    const response = await fetch(`${base}/api/v1/admin/users?sort=passwordHash&private=true`);
    assert.equal(response.status, 422);
    assert.equal(calls.length, 0);
  });
});

test('Platform Admin pre-parser counts only the approved mutation paths, not GET or unrelated admin POST', async () => {
  let count = 0;
  const app = express();
  app.use('/api/v1/admin', createPlatformAdminIpPreParserMiddleware({ platformAdminIpLimiter: (_req, _res, next) => { count += 1; next(); } }));
  app.use((_req, res) => res.sendStatus(204));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/v1/admin`;
    await fetch(`${base}/orgs`, { method: 'POST' });
    await fetch(`${base}/orgs/33333333-3333-4333-8333-333333333333/org-admins`, { method: 'POST' });
    await fetch(`${base}/orgs/33333333-3333-4333-8333-333333333333/status`, { method: 'PATCH' });
    await fetch(`${base}/users/22222222-2222-4222-8222-222222222222/platform-roles`, { method: 'PATCH' });
    await fetch(`${base}/users/22222222-2222-4222-8222-222222222222/status`, { method: 'PATCH' });
    await fetch(`${base}/orgs`);
    await fetch(`${base}/ORGS`);
    await fetch(`${base}/other`, { method: 'POST' });
    assert.equal(count, 5);
    await fetch(`${base}/users/22222222-2222-4222-8222-222222222222/closure-requests`, { method: 'POST' });
    await fetch(`${base}/account-closure-requests/22222222-2222-4222-8222-222222222222/decision`, { method: 'POST' });
    assert.equal(count, 7);
    count = 5;
    await fetch(`${base}/ORGS?x=1`, { method: 'POST' });
    await fetch(`${base}/orgs/33333333-3333-4333-8333-333333333333/ORG-ADMINS`, { method: 'POST' });
    await fetch(`${base}/orgs/33333333-3333-4333-8333-333333333333/STATUS`, { method: 'PATCH' });
    await fetch(`${base}/users/22222222-2222-4222-8222-222222222222/PLATFORM-ROLES`, { method: 'PATCH' });
    await fetch(`${base}/users/22222222-2222-4222-8222-222222222222/STATUS`, { method: 'PATCH' });
    assert.equal(count, 10);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

const GROUP = '44444444-4444-4444-8444-444444444444';
const SUCCESSOR = '55555555-5555-4555-8555-555555555555';
const send = (url, method, payload) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });

test('closing is asked for on its own route and forwards the chosen group owners', async () => {
  const successors = [{ groupPublicId: GROUP, successorUserPublicId: SUCCESSOR }];
  await withServer(async (base, calls) => {
    const asked = await send(`${base}/api/v1/admin/users/${USER}/closure-requests`, 'POST', { reason: 'Owner transfer', stepUpPassword: 'safe-test-value', communityOwnerSuccessors: successors });
    assert.equal(asked.status, 201);
    const decided = await send(`${base}/api/v1/admin/account-closure-requests/${GROUP}/decision`, 'POST', { decision: 'approve', stepUpPassword: 'safe-test-value' });
    assert.equal(decided.status, 200);
    const preview = await fetch(`${base}/api/v1/admin/users/${USER}/closure-preview`);
    assert.equal(preview.status, 200);
    assert.deepEqual(calls.map(([name]) => name), ['requestClosure', 'decideClosure', 'previewClosure']);
    assert.deepEqual(calls[0][1].communityOwnerSuccessors, successors);
    assert.equal(calls[1][1].requestPublicId, GROUP);
  });
});

test('one-step closing and malformed closure requests are refused before the service', async () => {
  const base422 = { reason: 'Close', stepUpPassword: 'safe-test-value' };
  await withServer(async (base, calls) => {
    const status = `${base}/api/v1/admin/users/${USER}/status`;
    const ask = `${base}/api/v1/admin/users/${USER}/closure-requests`;
    const decide = `${base}/api/v1/admin/account-closure-requests/${GROUP}/decision`;
    for (const [url, method, payload] of [
      [status, 'PATCH', { ...base422, status: 'disabled_pseudonymized' }],
      [status, 'PATCH', { ...base422, status: 'suspended', communityOwnerSuccessors: [] }],
      [ask, 'POST', { ...base422, communityOwnerSuccessors: [{ groupPublicId: GROUP, successorUserPublicId: SUCCESSOR }, { groupPublicId: GROUP.toUpperCase(), successorUserPublicId: USER }] }],
      [ask, 'POST', { ...base422, communityOwnerSuccessors: [{ groupPublicId: 'not-a-uuid', successorUserPublicId: SUCCESSOR }] }],
      [ask, 'POST', { ...base422, communityOwnerSuccessors: [{ groupPublicId: GROUP, successorUserPublicId: SUCCESSOR, extra: 'nope' }] }],
      [ask, 'POST', { stepUpPassword: 'safe-test-value' }],
      [decide, 'POST', { decision: 'close', stepUpPassword: 'safe-test-value' }],
      [decide, 'POST', { decision: 'approve' }],
    ]) {
      const response = await send(url, method, payload);
      assert.equal(response.status, 422, JSON.stringify(payload));
      assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
    }
    assert.equal(calls.length, 0);
  });
});

test('global JSON parser skips the four additional platform-admin mutation routes so auth/limiter run first', async () => {
  const roleId = '66666666-6666-4666-8666-666666666666';
  const incidentId = '77777777-7777-4777-8777-777777777777';
  const observed = [];
  const app = createFoundationApp({
    config: { APP_ENV: 'test', JSON_BODY_LIMIT_BYTES: 1024, TRUST_PROXY: false },
    logger: null,
    registerRoutes(targetApp) {
      targetApp.use('/api/v1/admin', (req, res, next) => {
        observed.push({ path: req.path, parsedBeforeAuth: req.body !== undefined });
        if (req.headers['x-test-auth'] !== 'ok') {
          res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
          return;
        }
        next();
      });
      targetApp.post('/api/v1/admin/orgs/:orgId/org-admins/revoke', express.json({ limit: 1024, strict: true }), jsonParseErrorMapper, (req, res) => res.json({ ok: true, body: req.body }));
      targetApp.post('/api/v1/admin/platform-role-requests', express.json({ limit: 1024, strict: true }), jsonParseErrorMapper, (req, res) => res.json({ ok: true, body: req.body }));
      targetApp.post('/api/v1/admin/platform-role-requests/:id/decision', express.json({ limit: 1024, strict: true }), jsonParseErrorMapper, (req, res) => res.json({ ok: true, body: req.body }));
      targetApp.post('/api/v1/admin/security-incidents/:id/review', express.json({ limit: 1024, strict: true }), jsonParseErrorMapper, (req, res) => res.json({ ok: true, body: req.body }));
      targetApp.post('/api/v1/other', (req, res) => res.json({ ok: true, parsed: req.body !== undefined }));
    },
  });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const paths = [
      `/api/v1/admin/orgs/${ORG}/org-admins/revoke`,
      '/api/v1/admin/platform-role-requests',
      `/api/v1/admin/platform-role-requests/${roleId}/decision`,
      `/api/v1/admin/security-incidents/${incidentId}/review`,
    ];
    for (const p of paths) {
      // Unauthenticated request with invalid JSON / oversized payload must hit auth (401), not global JSON parser (400/413).
      const unauth = await fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{invalid' });
      assert.equal(unauth.status, 401, p);
      // Authorized request still gets parsed and bounded by local express.json.
      const oversized = await fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' }, body: JSON.stringify({ pad: 'a'.repeat(2048) }) });
      assert.equal(oversized.status, 413, p);
      const valid = await fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-auth': 'ok' }, body: JSON.stringify({ ok: 1 }) });
      assert.equal(valid.status, 200, p);
      assert.deepEqual((await valid.json()).body, { ok: 1 });
    }
    assert.ok(observed.every((entry) => entry.parsedBeforeAuth === false));
    // Non-listed route still uses global JSON parser.
    const other = await fetch(`${base}/api/v1/other`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hello: 'world' }) });
    assert.equal(other.status, 200);
    assert.equal((await other.json()).parsed, true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
