import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createFoundationApp } from '../../src/http/app.js';
import { createAuthRateLimiters, resolveNormalizedIpKey } from '../../src/http/middleware/rate-limiter.js';
import { createAppRuntime } from '../../src/runtime/create-app-runtime.js';
import {
  createOrgAssignmentIpPreParserMiddleware,
  createOrgAssignmentRouter,
} from '../../src/modules/trust-governance/org-assignment.routes.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const FIXED_NOW = new Date('2026-12-18T12:00:00.000Z');
const VALID_BODY = {
  email: 'learner@example.test',
  roles: ['learner'],
  reason: 'Assign learner to approved organization',
};

function createServiceHarness() {
  const calls = { authorization: 0, assignments: 0 };
  const service = {
    async authorizeOrgAdminForDirectAssignment({ authContext, organizationPublicId }) {
      calls.authorization += 1;
      if (authContext?.userId === 'non-admin') {
        throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Org Admin membership required' });
      }
      const organizationId = organizationPublicId === ORG_A ? '501' : organizationPublicId === ORG_B ? '502' : null;
      if (!organizationId) {
        throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
      }
      return { organizationId, organizationPublicId };
    },
    async listMembers() {
      return { items: [], pagination: { limit: 20, offset: 0, total: 0 } };
    },
    async assignMember() {
      calls.assignments += 1;
      return { statusCode: 201, data: { membershipStatus: 'active', assignedRoles: ['LEARNER'] } };
    },
    async updateMemberRoles() {
      calls.assignments += 1;
      return { statusCode: 200, data: { membershipId: '20', roles: ['learner'] } };
    },
    async revokeMember() {
      calls.assignments += 1;
      return { statusCode: 200, data: { membershipStatus: 'revoked' } };
    },
  };
  return { calls, service };
}

function createAuthMiddleware() {
  return (req, _res, next) => {
    const authorization = req.headers.authorization;
    if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Bearer access token is required' }));
    }
    const token = authorization.slice('Bearer '.length);
    req.auth = { userId: token, tokenVersion: '1' };
    return next();
  };
}

async function listen(t, app, rateLimiters) {
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    await rateLimiters.shutdown();
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function createApp({ rateLimiters, extraRoutes = () => {}, serviceHarness = createServiceHarness() }) {
  const router = createOrgAssignmentRouter({
    orgAssignmentService: serviceHarness.service,
    authenticateMiddleware: createAuthMiddleware(),
    rateLimiters,
  });
  const app = createFoundationApp({
    config: { APP_ENV: 'development', TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 262144 },
    registerPreBodyMiddleware(apiApp) {
      apiApp.use(
        '/api/v1/orgs/:orgId/members',
        createOrgAssignmentIpPreParserMiddleware({ rateLimiters }),
      );
    },
    registerRoutes(apiApp) {
      extraRoutes(apiApp);
      apiApp.use('/api/v1/orgs', router);
    },
  });
  return { app, serviceHarness };
}

async function requestAssignment(baseUrl, {
  organizationPublicId = ORG_A,
  token = 'org-admin-a',
  body = VALID_BODY,
  headers = {},
  rawBody = null,
  query = '',
} = {}) {
  const requestHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers };
  const requestBody = rawBody ?? JSON.stringify(body);
  return fetch(`${baseUrl}/api/v1/orgs/${organizationPublicId}/members${query}`, {
    method: 'POST',
    headers: requestHeaders,
    body: requestBody,
  });
}

test('[PURE UNIT] direct-assignment limit IP key uses socket peer, ignores spoofed forwarding values, and normalizes IPv6 /56', () => {
  const request = (remoteAddress, forwardedFor) => ({
    app: { get: () => false },
    socket: { remoteAddress },
    ip: '198.51.100.9',
    headers: { 'x-forwarded-for': forwardedFor },
  });

  const keyA = resolveNormalizedIpKey(request('192.0.2.10', '203.0.113.1'));
  const spoofedKeyA = resolveNormalizedIpKey(request('192.0.2.10', '203.0.113.250'));
  const keyB = resolveNormalizedIpKey(request('192.0.2.11', '203.0.113.1'));
  assert.equal(keyA, spoofedKeyA);
  assert.notEqual(keyA, keyB);

  const ipv6A = resolveNormalizedIpKey(request('2001:db8:abcd:1200::1', ''));
  const ipv6SameSubnet = resolveNormalizedIpKey(request('2001:db8:abcd:12ff::2', ''));
  const ipv6DifferentSubnet = resolveNormalizedIpKey(request('2001:db8:abcd:1300::1', ''));
  assert.equal(ipv6A, ipv6SameSubnet);
  assert.notEqual(ipv6A, ipv6DifferentSubnet);
});

test('[MOCK HTTP] direct-assignment limit IP limiter accepts 120/15m attempts and returns 429 with Retry-After on attempt 121 despite XFF changes', async (t) => {
  const rateLimiters = createAuthRateLimiters({ now: () => new Date(FIXED_NOW) });
  const app = createFoundationApp({
    config: { APP_ENV: 'development', TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 262144 },
    registerRoutes(apiApp) {
      apiApp.get('/api/v1/test/direct-assignment-ip', rateLimiters.directAssignmentIpLimiter, (_req, res) => {
        res.status(200).json({ ok: true });
      });
    },
  });
  const baseUrl = await listen(t, app, rateLimiters);

  for (let index = 0; index < 120; index += 1) {
    const response = await fetch(`${baseUrl}/api/v1/test/direct-assignment-ip`, {
      headers: { 'x-forwarded-for': `203.0.113.${(index % 250) + 1}` },
    });
    assert.equal(response.status, 200, `request ${index + 1}`);
  }
  const blocked = await fetch(`${baseUrl}/api/v1/test/direct-assignment-ip`, {
    headers: { 'x-forwarded-for': '198.51.100.250' },
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');
  assert.equal((await blocked.json()).error.code, 'RATE_LIMIT_EXCEEDED');
  assert.equal(rateLimiters.trackedStores[17].getActiveEntryCount(), 1);
});

test('[MOCK HTTP] direct-assignment limit organization bucket is canonical, shared across Org Admins, isolated by organization, and blocks writes at 61', async (t) => {
  const rateLimiters = createAuthRateLimiters({ now: () => new Date(FIXED_NOW) });
  const { app, serviceHarness } = createApp({ rateLimiters });
  const baseUrl = await listen(t, app, rateLimiters);

  for (let index = 0; index < 60; index += 1) {
    const response = await requestAssignment(baseUrl, {
      token: index % 2 === 0 ? 'org-admin-a' : 'org-admin-b',
      query: '?organizationId=502',
      headers: { 'x-organization-id': '502' },
    });
    assert.equal(response.status, 201, `Org A request ${index + 1}`);
  }
  assert.equal(serviceHarness.calls.assignments, 60);

  const blocked = await requestAssignment(baseUrl, { token: 'org-admin-b' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');
  assert.equal((await blocked.json()).error.code, 'RATE_LIMIT_EXCEEDED');
  assert.equal(serviceHarness.calls.assignments, 60, 'rate-limited request has no assignment write');

  const otherOrganization = await requestAssignment(baseUrl, { organizationPublicId: ORG_B, token: 'org-admin-b' });
  assert.equal(otherOrganization.status, 201, 'Organization B has a separate canonical bucket');
  assert.equal(serviceHarness.calls.assignments, 61);
  const orgStore = rateLimiters.trackedStores[18];
  assert.deepEqual([...orgStore.entries.keys()].sort(), ['direct-assignment:org:501', 'direct-assignment:org:502']);
});

test('[MOCK HTTP] unauthenticated and non-Org-Admin requests never consume the organization bucket', async (t) => {
  const rateLimiters = createAuthRateLimiters({ now: () => new Date(FIXED_NOW) });
  const { app, serviceHarness } = createApp({ rateLimiters });
  const baseUrl = await listen(t, app, rateLimiters);

  const unauthenticated = await fetch(`${baseUrl}/api/v1/orgs/${ORG_B}/members`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(VALID_BODY),
  });
  assert.equal(unauthenticated.status, 401);
  for (let index = 0; index < 5; index += 1) {
    const denied = await requestAssignment(baseUrl, { organizationPublicId: ORG_B, token: 'non-admin' });
    assert.equal(denied.status, 403);
  }
  const authorizationCallsBeforeInvalidPath = serviceHarness.calls.authorization;
  const invalidOrganizationId = await requestAssignment(baseUrl, { organizationPublicId: 'not-a-uuid' });
  assert.equal(invalidOrganizationId.status, 404);
  assert.equal(serviceHarness.calls.authorization, authorizationCallsBeforeInvalidPath);
  assert.equal(rateLimiters.trackedStores[18].getActiveEntryCount(), 0);

  for (let index = 0; index < 60; index += 1) {
    const allowed = await requestAssignment(baseUrl, { organizationPublicId: ORG_B, token: 'org-admin-b' });
    assert.equal(allowed.status, 201, `authorized Org B request ${index + 1}`);
  }
  const blocked = await requestAssignment(baseUrl, { organizationPublicId: ORG_B, token: 'org-admin-a' });
  assert.equal(blocked.status, 429);
  assert.equal(serviceHarness.calls.assignments, 60);
});

test('[MOCK HTTP] direct-assignment limit store saturation fails closed without evicting active organization buckets; malformed JSON is parsed only after auth and RL', async (t) => {
  const rateLimiters = createAuthRateLimiters({ maxEntries: 1, now: () => new Date(FIXED_NOW) });
  const { app, serviceHarness } = createApp({ rateLimiters });
  const baseUrl = await listen(t, app, rateLimiters);

  const malformed = await requestAssignment(baseUrl, { rawBody: '{invalid' });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, 'INVALID_JSON_SYNTAX');
  assert.equal(rateLimiters.trackedStores[18].entries.get('direct-assignment:org:501').totalHits, 1);
  assert.equal(serviceHarness.calls.assignments, 0);

  const saturation = await requestAssignment(baseUrl, { organizationPublicId: ORG_B });
  assert.equal(saturation.status, 429);
  assert.equal(saturation.headers.get('retry-after'), '900');
  assert.equal((await saturation.json()).error.code, 'RATE_LIMIT_EXCEEDED');
  const orgStore = rateLimiters.trackedStores[18];
  assert.deepEqual([...orgStore.entries.keys()], ['direct-assignment:org:501']);

  const existingBucketStillWorks = await requestAssignment(baseUrl, { organizationPublicId: ORG_A });
  assert.equal(existingBucketStillWorks.status, 201);
  assert.equal(orgStore.entries.get('direct-assignment:org:501').totalHits, 2);
  assert.equal(serviceHarness.calls.assignments, 1);
});

test('[PURE UNIT] direct-assignment store expiry and shutdown release entries and cleanup timers', async () => {
  let nowMs = FIXED_NOW.getTime();
  const rateLimiters = createAuthRateLimiters({ now: () => new Date(nowMs) });
  const ipStore = rateLimiters.trackedStores[15];
  const orgStore = rateLimiters.trackedStores[16];
  try {
    assert.ok(ipStore.interval);
    assert.ok(orgStore.interval);
    assert.equal(ipStore.interval.hasRef(), false);
    assert.equal(orgStore.interval.hasRef(), false);
    await orgStore.increment('direct-assignment:org:501');
    nowMs += 15 * 60 * 1000 + 1;
    assert.equal(orgStore.pruneExpired().evictedExpiredCount, 1);
    assert.equal(orgStore.getActiveEntryCount(), 0);
    const newBucket = await orgStore.increment('direct-assignment:org:502');
    assert.equal(newBucket.totalHits, 1);
    assert.deepEqual([...orgStore.entries.keys()], ['direct-assignment:org:502']);
  } finally {
    await rateLimiters.shutdown();
  }
  assert.equal(ipStore.interval, null);
  assert.equal(orgStore.interval, null);
  assert.equal(orgStore.getActiveEntryCount(), 0);
});

test('[PURE UNIT] default direct-assignment composition refuses unapproved trust-proxy and non-development environments', () => {
  assert.throws(
    () => createAppRuntime({ config: { APP_ENV: 'production', TRUST_PROXY: false } }),
    /only for Development\/Academic-Demo/,
  );
  assert.throws(
    () => createAppRuntime({ config: { APP_ENV: 'development', TRUST_PROXY: true } }),
    /only for Development\/Academic-Demo/,
  );
});
