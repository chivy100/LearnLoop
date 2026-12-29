import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createMeContextsRouter } from '../../src/modules/identity/auth.routes.js';
import { createPersonalGrowthRouter } from '../../src/modules/growth/personal-growth.routes.js';

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const EMPTY_PAGE = { items: [], pagination: { mode: 'cursor', limit: 20, hasNext: false, nextCursor: null } };

const EXPECTED_AUTHENTICATED_ROUTES = [
  ['GET', '/profiles/:publicUserRef'],
  ['GET', '/growth/profile'],
  ['PATCH', '/growth/profile'],
  ['GET', '/growth/skills'],
  ['POST', '/growth/skills'],
  ['GET', '/growth/skills/:skillId/evidences'],
  ['PATCH', '/growth/skills/:skillId'],
  ['DELETE', '/growth/skills/:skillId'],
  ['PATCH', '/growth/skills/:userSkillId/evidences/:evidenceId'],
  ['DELETE', '/growth/skills/:userSkillId/evidences/:evidenceId'],
  ['POST', '/growth/skills/:userSkillId/evidences/:evidenceId/share'],
  ['DELETE', '/growth/skills/:userSkillId/evidences/:evidenceId/share'],
  ['GET', '/growth/skill-checks/:skillId'],
  ['POST', '/growth/skill-checks/:checkId/attempts'],
  ['GET', '/growth/career-goals'],
  ['POST', '/growth/career-goals'],
  ['PATCH', '/growth/career-goals/:goalId'],
  ['DELETE', '/growth/career-goals/:goalId'],
  ['GET', '/growth/gap-analysis'],
  ['POST', '/growth/gap-analysis/ai-explain'],
  ['GET', '/growth/roadmaps'],
  ['POST', '/growth/roadmaps'],
  ['PATCH', '/growth/roadmaps/:roadmapId'],
  ['DELETE', '/growth/roadmaps/:roadmapId'],
  ['GET', '/growth/roadmaps/:roadmapId/items'],
  ['POST', '/growth/roadmaps/:roadmapId/items'],
  ['PUT', '/growth/roadmaps/:roadmapId/items/order'],
  ['PATCH', '/growth/roadmaps/:roadmapId/items/:itemId'],
  ['DELETE', '/growth/roadmaps/:roadmapId/items/:itemId'],
  ['GET', '/growth/journals'],
  ['POST', '/growth/journals'],
  ['PATCH', '/growth/journals/:journalId'],
  ['DELETE', '/growth/journals/:journalId'],
  ['POST', '/growth/journals/:journalId/consents'],
  ['GET', '/growth/journals/:journalId/consents'],
  ['POST', '/growth/consents/:consentId/revoke'],
  ['GET', '/orgs/:orgId/shared-journals'],
  ['GET', '/orgs/:orgId/shared-journals/:journalId'],
  ['GET', '/orgs/:orgId/evidence-reviews'],
  ['POST', '/orgs/:orgId/evidence-reviews/:evidenceId/decision'],
];

const EXPECTED_EXCLUDED_ROUTES = [];

function createStubService() {
  return {
    async getPublicProfile() { return { ok: true }; },
    async getProfile() { return { ok: true }; },
    async patchProfile() { return { ok: true }; },
    async listSkills() { return EMPTY_PAGE; },
    async createSkill() { return { id: '1' }; },
    async listSkillEvidence() { return EMPTY_PAGE; },
    async patchSkill() { return { ok: true }; },
    async deleteSkill() { return { deleted: true }; },
    async updateEvidence() { return { ok: true }; },
    async deleteEvidence() { return { deleted: true }; },
    async shareEvidence() { return { shared: true }; },
    async revokeEvidenceShare() { return { revoked: true }; },
    async listEvidenceReviewQueue() { return EMPTY_PAGE; },
    async decideEvidenceReview() { return { outcome: 'approved' }; },
    async listGoals() { return EMPTY_PAGE; },
    async createGoal() { return { id: '1' }; },
    async patchGoal() { return { ok: true }; },
    async deleteGoal() { return { deleted: true }; },
    async getGapAnalysis() { return { gaps: [] }; },
    async explainGapWithAi() { return { explanation: 'stub' }; },
    async listRoadmaps() { return EMPTY_PAGE; },
    async createRoadmap() { return { id: '1' }; },
    async patchRoadmap() { return { ok: true }; },
    async deleteRoadmap() { return { deleted: true }; },
    async listRoadmapItems() { return EMPTY_PAGE; },
    async createRoadmapItem() { return { id: '1' }; },
    async reorderRoadmapItems() { return { ok: true }; },
    async patchRoadmapItem() { return { ok: true }; },
    async deleteRoadmapItem() { return { deleted: true }; },
    async listJournals() { return EMPTY_PAGE; },
    async createJournal() { return { id: '1' }; },
    async patchJournal() { return { ok: true }; },
    async deleteJournal() { return { deleted: true }; },
    async grantJournalConsent() { return { id: '1' }; },
    async listJournalConsents() { return EMPTY_PAGE; },
    async revokeJournalConsent() { return { status: 'revoked' }; },
    async getSharedJournal() { return { id: '1' }; },
  };
}

function createStubSkillCheckService() {
  return {
    async getSkillCheck() { return { check: null, attempts: [] }; },
    async submitSkillCheckAttempt() { return { replayed: false, attempt: { id: '1' } }; },
  };
}

async function startTestApp(t, { rateLimiters, authMiddleware, includeMeContexts = false, trustProxy = false } = {}) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req-rl-test'; next(); });

  const auth = authMiddleware ?? ((req, _res, next) => {
    const rawId = req.get('x-test-auth-user');
    if (!rawId) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }));
    }
    req.auth = { userId: rawId, userPublicId: `user-${rawId}`, tokenVersion: '1' };
    return next();
  });

  if (includeMeContexts) {
    app.use('/api/v1/me', createMeContextsRouter({
      authService: { async getMyContexts() { return { contexts: [] }; } },
      authenticateMiddleware: auth,
      rateLimiters,
    }));
  }

  app.use('/api/v1', createPersonalGrowthRouter({
    service: createStubService(),
    skillCheckService: createStubSkillCheckService(),
    authenticateMiddleware: auth,
    rateLimiters,
  }));
  app.use(createGlobalErrorHandler());

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
}

function assertRateLimitedResponse(response, body) {
  assert.equal(response.status, 429);
  const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
  assert.equal(Number.isInteger(retryAfter) && retryAfter >= 1, true, 'Retry-After must be a positive integer');
  assert.equal(body.error?.code, 'RATE_LIMIT_EXCEEDED');
  assert.equal(body.error?.requestId, 'req-rl-test');
}

test('createPersonalGrowthRouter fails closed when standard authenticated rate limiters are missing', (t) => {
  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());
  const service = createStubService();
  const authenticateMiddleware = (_req, _res, next) => next();

  assert.throws(
    () => createPersonalGrowthRouter({ service, authenticateMiddleware }),
    /standard authenticated rate limiters/u,
  );
  assert.throws(
    () => createPersonalGrowthRouter({ service, authenticateMiddleware, rateLimiters: { personalGrowthIp: rateLimiters.personalGrowthIp } }),
    /standard authenticated rate limiters/u,
  );
  assert.throws(
    () => createPersonalGrowthRouter({ service, authenticateMiddleware, rateLimiters: { personalGrowthUser: rateLimiters.personalGrowthUser } }),
    /standard authenticated rate limiters/u,
  );
});

test('route classification and middleware ordering match canonical contract (all 40 routes use standard authenticated rate limit)', (t) => {
  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());
  const auth = (_req, _res, next) => next();

  const router = createPersonalGrowthRouter({
    service: createStubService(),
    skillCheckService: createStubSkillCheckService(),
    authenticateMiddleware: auth,
    rateLimiters,
  });

  const registered = new Map();
  for (const layer of router.stack) {
    if (!layer.route) continue;
    const method = Object.keys(layer.route.methods).find((m) => layer.route.methods[m]).toUpperCase();
    const key = `${method} ${layer.route.path}`;
    registered.set(key, layer.route.stack.map((s) => s.handle));
  }

  assert.equal(
    registered.size,
    EXPECTED_AUTHENTICATED_ROUTES.length + EXPECTED_EXCLUDED_ROUTES.length,
    'every personal-growth route must be explicitly classified',
  );

  for (const [method, path] of EXPECTED_AUTHENTICATED_ROUTES) {
    const handles = registered.get(`${method} ${path}`);
    assert.ok(handles, `missing expected route ${method} ${path}`);
    assert.equal(handles[0], rateLimiters.personalGrowthIp, `${method} ${path} must run personalGrowthIp first`);
    assert.equal(handles[1], auth, `${method} ${path} must run authenticateMiddleware second`);
    assert.equal(handles[2], rateLimiters.personalGrowthUser, `${method} ${path} must run personalGrowthUser third`);
  }

  for (const [method, path] of EXPECTED_EXCLUDED_ROUTES) {
    const handles = registered.get(`${method} ${path}`);
    assert.ok(handles, `missing expected route ${method} ${path}`);
    assert.equal(handles[0], auth, `${method} ${path} must start with authenticateMiddleware (not the rate limiter)`);
    assert.equal(handles.includes(rateLimiters.personalGrowthIp), false, `${method} ${path} must NOT use personalGrowthIp`);
    assert.equal(handles.includes(rateLimiters.personalGrowthUser), false, `${method} ${path} must NOT use personalGrowthUser`);
  }
});

test('runtime executes personalGrowthIp -> auth -> personalGrowthUser and short-circuits on failure', async (t) => {
  const realLimiters = createAuthRateLimiters({
    limitsOverride: { personalGrowthIpLimit: 2, personalGrowthUserLimit: 5 },
  });
  t.after(() => realLimiters.shutdown());

  const events = [];
  const wrappedLimiters = {
    personalGrowthIp(req, res, next) {
      events.push('ip');
      return realLimiters.personalGrowthIp(req, res, next);
    },
    personalGrowthUser(req, res, next) {
      events.push('user');
      return realLimiters.personalGrowthUser(req, res, next);
    },
  };
  const auth = (req, _res, next) => {
    events.push('auth');
    if (!req.get('x-test-auth-user')) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }));
    }
    req.auth = { userId: req.get('x-test-auth-user'), tokenVersion: '1' };
    return next();
  };

  const base = await startTestApp(t, { rateLimiters: wrappedLimiters, authMiddleware: auth });

  // Request 1: authenticated succeeds -> ip, auth, user
  const ok = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '10' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(events, ['ip', 'auth', 'user']);

  // Request 2: unauthenticated fails at auth -> ip, auth (user limiter never runs)
  events.length = 0;
  const unauth = await fetch(`${base}/api/v1/growth/profile`);
  assert.equal(unauth.status, 401);
  assert.deepEqual(events, ['ip', 'auth']);

  // Request 3: IP limit exceeded -> ip only (auth and user never run)
  events.length = 0;
  const limited = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '10' } });
  assertRateLimitedResponse(limited, await limited.json());
  assert.deepEqual(events, ['ip']);
});

test('personalGrowthUser enforces default 600/15m metadata, uses trusted req.auth.userId, and ignores spoofed client keys', async (t) => {
  const defaultLimiters = createAuthRateLimiters();
  t.after(() => defaultLimiters.shutdown());
  const defaultBase = await startTestApp(t, { rateLimiters: defaultLimiters });
  const probe = await fetch(`${defaultBase}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '42' } });
  assert.equal(probe.status, 200);
  const policyHeader = probe.headers.get('ratelimit-policy') ?? '';
  assert.match(policyHeader, /q=600/u, 'user standard authenticated rate limit policy must default to 600 requests / 15m');

  const ipDefaultLimiters = createAuthRateLimiters({ limitsOverride: { personalGrowthUserLimit: 2000 } });
  t.after(() => ipDefaultLimiters.shutdown());
  const ipOnlyBase = await startTestApp(t, {
    rateLimiters: {
      personalGrowthIp: ipDefaultLimiters.personalGrowthIp,
      personalGrowthUser: (_req, _res, next) => next(),
    },
  });
  const ipProbe = await fetch(`${ipOnlyBase}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '42' } });
  assert.equal(ipProbe.status, 200);
  assert.match(ipProbe.headers.get('ratelimit-policy') ?? '', /q=1200/u, 'IP standard authenticated rate limit policy must default to 1200 requests / 15m');

  const rateLimiters = createAuthRateLimiters({
    limitsOverride: { personalGrowthIpLimit: 100, personalGrowthUserLimit: 2 },
  });
  t.after(() => rateLimiters.shutdown());
  const base = await startTestApp(t, { rateLimiters });

  const r1 = await fetch(`${base}/api/v1/growth/profile?userId=spoof-1`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      'x-test-auth-user': '7',
      'x-user-id': 'spoof-1',
      'x-forwarded-for': '203.0.113.1',
    },
    body: JSON.stringify({ userId: 'spoof-1', headline: 'one' }),
  });
  assert.equal(r1.status, 200);

  const r2 = await fetch(`${base}/api/v1/growth/profile?userId=spoof-2`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      'x-test-auth-user': '7',
      'x-user-id': 'spoof-2',
      'x-forwarded-for': '203.0.113.2',
    },
    body: JSON.stringify({ userId: 'spoof-2', headline: 'two' }),
  });
  assert.equal(r2.status, 200);

  // Same trusted req.auth.userId=7 with completely different spoofed identifiers must still hit 429
  const r3 = await fetch(`${base}/api/v1/growth/profile?userId=spoof-3`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      'x-test-auth-user': '7',
      'x-user-id': 'spoof-3',
      'x-forwarded-for': '203.0.113.3',
    },
    body: JSON.stringify({ userId: 'spoof-3', headline: 'three' }),
  });
  const body3 = await r3.json();
  assertRateLimitedResponse(r3, body3);
  assert.equal(JSON.stringify(body3).includes('spoof-3'), false);
  assert.equal(JSON.stringify(body3).includes('growth:user:7'), false);

  // Different authenticated user from same socket IP is not blocked by user 7's bucket
  const otherUser = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '8' } });
  assert.equal(otherUser.status, 200);
});

test('personalGrowthUser fails closed with 401 when req.auth.userId is absent or blank', async (t) => {
  const rateLimiters = createAuthRateLimiters();
  t.after(() => rateLimiters.shutdown());

  for (const badAuth of [undefined, {}, { userId: '' }, { userId: '   ' }]) {
    let receivedError = null;
    await new Promise((resolve) => {
      rateLimiters.personalGrowthUser(
        { auth: badAuth, headers: {}, socket: { remoteAddress: '127.0.0.1' }, app: { get: () => false } },
        { setHeader() {}, getHeader() { return undefined; } },
        (err) => { receivedError = err; resolve(); },
      );
    });
    assert.equal(receivedError?.statusCode, 401);
    assert.equal(receivedError?.code, 'UNAUTHORIZED');
  }
});

test('personalGrowthIp keys on socket peer IP and ignores spoofed X-Forwarded-For when TRUST_PROXY=false', async (t) => {
  const rateLimiters = createAuthRateLimiters({
    limitsOverride: { personalGrowthIpLimit: 2, personalGrowthUserLimit: 100 },
  });
  t.after(() => rateLimiters.shutdown());
  const base = await startTestApp(t, { rateLimiters, trustProxy: false });

  const r1 = await fetch(`${base}/api/v1/growth/profile`, {
    headers: { 'x-test-auth-user': '101', 'x-forwarded-for': '198.51.100.1' },
  });
  const r2 = await fetch(`${base}/api/v1/growth/profile`, {
    headers: { 'x-test-auth-user': '102', 'x-forwarded-for': '198.51.100.2' },
  });
  const r3 = await fetch(`${base}/api/v1/growth/profile`, {
    headers: { 'x-test-auth-user': '103', 'x-forwarded-for': '198.51.100.3' },
  });

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assertRateLimitedResponse(r3, await r3.json());
});

test('personalGrowthUser bounded store saturation fails closed without evicting active buckets', async (t) => {
  const rateLimiters = createAuthRateLimiters({
    maxEntries: 1,
    limitsOverride: { personalGrowthIpLimit: 100, personalGrowthUserLimit: 10 },
  });
  t.after(() => rateLimiters.shutdown());
  const base = await startTestApp(t, { rateLimiters });

  const u1First = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '1' } });
  assert.equal(u1First.status, 200);

  // Store capacity is 1; new user key must fail closed with 429
  const u2Blocked = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '2' } });
  assertRateLimitedResponse(u2Blocked, await u2Blocked.json());

  // Existing active user 1 bucket was NOT evicted and still succeeds under its limit of 10
  const u1Second = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '1' } });
  assert.equal(u1Second.status, 200);
});

test('evidence review routes are limited by standard authenticated rate limit', async (t) => {
  const rateLimiters = createAuthRateLimiters({
    limitsOverride: { personalGrowthIpLimit: 10, personalGrowthUserLimit: 2 },
  });
  t.after(() => rateLimiters.shutdown());
  const base = await startTestApp(t, { rateLimiters });

  const queueRes = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews`, {
    headers: { 'x-test-auth-user': '7' },
  });
  assert.equal(queueRes.status, 200);

  const decisionRes = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews/1/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-auth-user': '7' },
    body: JSON.stringify({ outcome: 'approved' }),
  });
  assert.equal(decisionRes.status, 200);

  // User 7 bucket (limit 2) is now exhausted across + Personal Growth standard authenticated rate limit
  const blockedQueue = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews`, {
    headers: { 'x-test-auth-user': '7' },
  });
  assertRateLimitedResponse(blockedQueue, await blockedQueue.json());

  const blockedDecision = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews/1/decision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-auth-user': '7' },
    body: JSON.stringify({ outcome: 'approved' }),
  });
  assertRateLimitedResponse(blockedDecision, await blockedDecision.json());

  // Separate user is unaffected while IP limit remains available
  const otherUserRes = await fetch(`${base}/api/v1/orgs/${ORG_A}/evidence-reviews`, {
    headers: { 'x-test-auth-user': '8' },
  });
  assert.equal(otherUserRes.status, 200);
});

test('Personal Growth standard authenticated rate limit buckets are isolated from /me/contexts', async (t) => {
  const rateLimiters = createAuthRateLimiters({
    limitsOverride: {
      personalGrowthIpLimit: 2,
      personalGrowthUserLimit: 1,
      meContextsIpLimit: 2,
      meContextsUserLimit: 1,
    },
  });
  t.after(() => rateLimiters.shutdown());
  const base = await startTestApp(t, { rateLimiters, includeMeContexts: true });

  // Exhaust Personal Growth user 7 bucket and IP bucket (2 hits total on growth IP)
  const pg1 = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '7' } });
  assert.equal(pg1.status, 200);
  const pg2 = await fetch(`${base}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '7' } });
  assertRateLimitedResponse(pg2, await pg2.json());

  // /me/contexts for the exact same user 7 and socket IP still succeeds on its own isolated stores
  const ctx1 = await fetch(`${base}/api/v1/me/contexts`, { headers: { 'x-test-auth-user': '7' } });
  assert.equal(ctx1.status, 200);

  // Exhaust /me/contexts user 7 bucket independently
  const ctx2 = await fetch(`${base}/api/v1/me/contexts`, { headers: { 'x-test-auth-user': '7' } });
  assertRateLimitedResponse(ctx2, await ctx2.json());

  // Separate user buckets remain independent from /me/contexts as well
  const ctxLimiters = createAuthRateLimiters({
    limitsOverride: {
      personalGrowthIpLimit: 5,
      personalGrowthUserLimit: 2,
      meContextsIpLimit: 1,
      meContextsUserLimit: 1,
    },
  });
  t.after(() => ctxLimiters.shutdown());
  const base2 = await startTestApp(t, { rateLimiters: ctxLimiters, includeMeContexts: true });
  assert.equal((await fetch(`${base2}/api/v1/me/contexts`, { headers: { 'x-test-auth-user': '9' } })).status, 200);
  const ctxIpBlocked = await fetch(`${base2}/api/v1/me/contexts`, { headers: { 'x-test-auth-user': '10' } });
  assertRateLimitedResponse(ctxIpBlocked, await ctxIpBlocked.json());
  assert.equal((await fetch(`${base2}/api/v1/growth/profile`, { headers: { 'x-test-auth-user': '9' } })).status, 200);

  // Tracked stores include the dedicated limiters and shutdown clears all active entries
  assert.equal(rateLimiters.trackedStores.length >= 2, true);
  assert.equal(rateLimiters.trackedStores.some((s) => s.getActiveEntryCount() > 0), true);
  await rateLimiters.shutdown();
  assert.equal(rateLimiters.trackedStores.every((s) => s.getActiveEntryCount() === 0), true);
});
