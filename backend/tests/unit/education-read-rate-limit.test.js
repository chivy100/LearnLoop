import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler, jsonParseErrorMapper, notFoundHandler, sendSuccess } from '../../src/http/error-handler.js';
import { createRl4RateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createRequestIdMiddleware } from '../../src/http/middleware/request-id.js';
import { registerEducationRoutes } from '../../src/modules/education/education.routes.js';
import { createEducationRouter } from '../../src/modules/education/education.routes.js';
import { createAppRuntime } from '../../src/runtime/create-app-runtime.js';
import { generateBase64UrlSigningKey32 } from '../../src/modules/identity/jwt.service.js';

const ORG_PUBLIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');

function createStubEducationDeps() {
  const noop = async () => ({ ok: true });
  return {
    analyticsService: { getReport: noop, getTopics: noop, persistProposalSnapshot: noop },
    proposalsService: { list: noop, getById: noop, create: noop, transition: noop },
    yswdService: { list: noop, create: noop, update: noop },
    hierarchyService: {
      listUnits: noop, createUnit: noop, updateUnit: noop, archiveUnit: noop,
      listPrograms: noop, createProgram: noop, updateProgram: noop, archiveProgram: noop,
      listCohorts: noop, createCohort: noop, updateCohort: noop, archiveCohort: noop,
      listCohortMembers: noop, addCohortMember: noop, revokeCohortMember: noop,
      listCohortInstructors: noop, addInstructorAssignment: noop, revokeInstructorAssignment: noop,
      restoreUnit: noop, restoreProgram: noop, restoreCohort: noop,
    },
  };
}

function createTestApp({ rl4, authUserHeader = 'x-test-user-id', trustProxy = false }) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(createRequestIdMiddleware({ trustProxy }));
  app.use(express.json());
  app.use(jsonParseErrorMapper);

  const deps = createStubEducationDeps();
  const authenticate = (req, _res, next) => {
    const userId = req.headers[authUserHeader];
    if (!userId) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }));
    }
    req.auth = { userId: String(userId), tokenVersion: '1' };
    return next();
  };

  app.use('/api/v1/orgs', createEducationRouter({
    ...deps,
    authenticateMiddleware: authenticate,
    rateLimiter: null,
    rl4IpLimiter: rl4.rl4Ip,
    rl4UserLimiter: rl4.rl4User,
    now: () => FIXED_NOW,
  }));

  app.get('/public/rl4-check', rl4.rl4PublicIp, (req, res) => {
    return sendSuccess(res, { statusCode: 200, data: { ok: true }, requestId: req.requestId, now: () => FIXED_NOW });
  });

  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: { debug() {}, info() {}, warn() {}, error() {} } }));
  return app;
}

async function listen(app, t) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('education-read limit enforces middleware ordering (rl4Ip -> auth -> rl4User) strictly on GET /reports and GET /topics ONLY', () => {
  const routes = [];
  const register = (method) => (path, ...handlers) => routes.push({ method, path, handlers });
  const router = { get: register('GET'), post: register('POST'), patch: register('PATCH') };

  const rl4Ip = () => {};
  const rl4User = () => {};
  const auth = () => {};
  const requireJson = () => {};

  registerEducationRoutes(router, {
    ...createStubEducationDeps(),
    authenticateMiddleware: auth,
    requireJsonContentType: requireJson,
    sendSuccess: () => {},
    rl4IpLimiter: rl4Ip,
    rl4UserLimiter: rl4User,
    now: () => FIXED_NOW,
  });

  assert.equal(routes.length, 36);

  const rl4Routes = new Set([
    'GET /:orgId/education/reports',
    'GET /:orgId/education/topics',
  ]);

  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    if (rl4Routes.has(key)) {
      assert.equal(r.handlers[0], rl4Ip, `${key} must run rl4Ip before authenticate`);
      assert.equal(r.handlers[1], auth, `${key} must run authenticate between rl4Ip and rl4User`);
      assert.equal(r.handlers[2], rl4User, `${key} must run rl4User after authenticate`);
    } else {
      assert.equal(r.handlers.includes(rl4Ip), false, `${key} must NOT include rl4Ip`);
      assert.equal(r.handlers.includes(rl4User), false, `${key} must NOT include rl4User`);
      assert.equal(r.handlers[0], auth, `${key} must start with authenticate`);
    }
  }
});

test('education-read limit enforces 60/15m user limit, 120/15m IP limit, ignores spoofed headers, and never limits other routes', async (t) => {
  const rl4 = createRl4RateLimiters({ now: () => FIXED_NOW });
  t.after(() => rl4.shutdown());
  assert.equal(rl4.trackedStores.length, 3);

  const app = createTestApp({ rl4 });
  const baseUrl = await listen(app, t);

  // 60 requests allowed for user 1 across /reports and /topics (shared education-read limit user bucket); 61st returns 429 + Retry-After
  for (let i = 1; i <= 60; i += 1) {
    const path = i % 2 === 0 ? 'topics' : 'reports';
    const res = await fetch(`${baseUrl}/api/v1/orgs/${ORG_PUBLIC_ID}/education/${path}`, {
      headers: {
        'x-test-user-id': '1',
        // Spoofed headers must NOT bypass user or IP buckets
        'X-Forwarded-For': `203.0.113.${i}`,
        'X-User-Id': `spoofed-${i}`,
        Connection: 'close',
      },
    });
    assert.equal(res.status, 200, `Request ${i} should succeed`);
  }

  const blockedUserRes = await fetch(`${baseUrl}/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports?userId=999`, {
    headers: {
      'x-test-user-id': '1',
      'X-Forwarded-For': '198.51.100.77',
      'X-User-Id': '999',
      Connection: 'close',
    },
  });
  assert.equal(blockedUserRes.status, 429);
  const blockedUserJson = await blockedUserRes.json();
  assert.equal(blockedUserJson.error.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(blockedUserRes.headers.get('retry-after')) >= 1);

  // User 2 still has 60 requests remaining on same socket IP (until IP hits 120!)
  for (let i = 1; i <= 59; i += 1) {
    const res = await fetch(`${baseUrl}/api/v1/orgs/${ORG_PUBLIC_ID}/education/reports`, {
      headers: { 'x-test-user-id': '2', Connection: 'close' },
    });
    assert.equal(res.status, 200, `User 2 request ${i} should succeed`);
  }

  // At this point IP has seen 61 (user 1) + 59 (user 2) = 120 hits; next request from user 3 is blocked by rl4Ip (120/15m)!
  const blockedIpRes = await fetch(`${baseUrl}/api/v1/orgs/${ORG_PUBLIC_ID}/education/topics`, {
    headers: {
      'x-test-user-id': '3',
      'X-Forwarded-For': '192.0.2.99',
      Connection: 'close',
    },
  });
  assert.equal(blockedIpRes.status, 429);
  const blockedIpJson = await blockedIpRes.json();
  assert.equal(blockedIpJson.error.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(blockedIpRes.headers.get('retry-after')) >= 1);

  // other routes MUST NOT be blocked even though both education-read limit user=1 and education-read limit IP are exhausted!
  const nonRl4Calls = [
    ['POST', `/api/v1/orgs/${ORG_PUBLIC_ID}/education/snapshots`, { reportCode: 'COHORT_PULSE_CONFIDENCE' }],
    ['GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`, undefined],
    ['POST', `/api/v1/orgs/${ORG_PUBLIC_ID}/improvement-proposals`, { title: 'T' }],
    ['GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did`, undefined],
    ['POST', `/api/v1/orgs/${ORG_PUBLIC_ID}/you-said-we-did`, { summaryHeadline: 'H' }],
    ['GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/education/units`, undefined],
    ['GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/education/programs`, undefined],
    ['GET', `/api/v1/orgs/${ORG_PUBLIC_ID}/education/cohorts`, undefined],
  ];
  for (const [method, path, body] of nonRl4Calls) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'x-test-user-id': '1',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        Connection: 'close',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    assert.ok(res.status === 200 || res.status === 201, `${method} ${path} must NOT be blocked by education-read limit (got ${res.status})`);
  }

  // rl4PublicIp uses a completely separate store/bucket -> still accepts 120 requests even after rl4Ip is exhausted!
  for (let i = 1; i <= 120; i += 1) {
    const res = await fetch(`${baseUrl}/public/rl4-check`, { headers: { Connection: 'close' } });
    assert.equal(res.status, 200, `Public education-read limit request ${i} should succeed`);
  }
  const blockedPublic = await fetch(`${baseUrl}/public/rl4-check`, { headers: { Connection: 'close' } });
  assert.equal(blockedPublic.status, 429);
  assert.equal((await blockedPublic.json()).error.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(blockedPublic.headers.get('retry-after')) >= 1);
});

test('education-read limit rl4User fails closed with 401 when req.auth.userId is missing', async () => {
  const rl4 = createRl4RateLimiters({ now: () => FIXED_NOW });
  try {
    const err = await new Promise((resolve) => {
      const req = { headers: { 'x-user-id': '42' }, query: { userId: '42' }, body: { userId: '42' }, socket: { remoteAddress: '127.0.0.1' }, app: { get: () => false } };
      const res = { setHeader() {}, getHeader() { return undefined; } };
      rl4.rl4User(req, res, (nextErr) => resolve(nextErr ?? null));
    });
    assert.ok(err instanceof AppError);
    assert.equal(err.statusCode, 401);
    assert.equal(err.code, 'UNAUTHORIZED');
  } finally {
    await rl4.shutdown();
  }
});

test('education-read limit fails closed on BoundedMemoryStore saturation without evicting active buckets and on store errors', async (t) => {
  // Saturation test: maxEntries = 1
  const rl4Sat = createRl4RateLimiters({
    limitsOverride: { rl4UserLimit: 5 },
    maxEntries: 1,
    now: () => FIXED_NOW,
  });
  t.after(() => rl4Sat.shutdown());

  const userStore = rl4Sat.trackedStores[1];
  const makeReq = (userId) => ({
    auth: { userId },
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    app: { get: () => false },
  });
  const makeRes = () => ({ setHeader() {}, append() {}, getHeader() { return undefined; } });
  const invoke = (mw, req) => new Promise((resolve) => mw(req, makeRes(), (err) => resolve(err ?? null)));

  // Active bucket for user 1 fills maxEntries=1
  assert.equal(await invoke(rl4Sat.rl4User, makeReq(1)), null);
  assert.equal(userStore.getActiveEntryCount(), 1);

  // New user 2 hits saturation -> fails closed 429 RATE_LIMIT_EXCEEDED + Retry-After, active bucket for user 1 preserved
  const satErr = await invoke(rl4Sat.rl4User, makeReq(2));
  assert.ok(satErr instanceof AppError);
  assert.equal(satErr.statusCode, 429);
  assert.equal(satErr.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(satErr.headers?.['Retry-After']) >= 1);
  assert.equal(userStore.getActiveEntryCount(), 1);
  assert.equal((await userStore.get('rl4:user:1'))?.totalHits, 1);

  // Store error test: increment throws -> fails closed 429 RATE_LIMIT_EXCEEDED + Retry-After
  const rl4Err = createRl4RateLimiters({ now: () => FIXED_NOW });
  t.after(() => rl4Err.shutdown());
  rl4Err.trackedStores[0].increment = async () => {
    throw new Error('store unavailable');
  };
  const storeErr = await invoke(rl4Err.rl4Ip, makeReq(1));
  assert.ok(storeErr instanceof AppError);
  assert.equal(storeErr.statusCode, 429);
  assert.equal(storeErr.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(storeErr.headers?.['Retry-After']) >= 1);
  assert.equal(storeErr.cause?.message, 'store unavailable');

  // shutdown() clears intervals and empties stores
  await rl4Sat.shutdown();
  for (const store of rl4Sat.trackedStores) {
    assert.equal(store.interval, null);
    assert.equal(store.getActiveEntryCount(), 0);
  }
});

test('createOrgAssignmentRuntime wires hierarchyService + education-read limit and closes cleanly', async () => {
  const runtime = createAppRuntime({
    config: {
      APP_ENV: 'test',
      TRUST_PROXY: false,
      COOKIE_SECURE: false,
      CORS_ALLOWED_ORIGINS: ['http://127.0.0.1:5173'],
      MAIL_TRANSPORT_MODE: 'disabled',
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3306,
      MYSQL_TLS_SERVER_NAME: 'localhost',
      MYSQL_SSL_CA: null,
      MYSQL_USER: 'test_user',
      MYSQL_PASSWORD: 'test_password',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_CONNECTION_LIMIT: 2,
      JSON_BODY_LIMIT_BYTES: 1024 * 1024,
      JWT_ISSUER: 'learnloop-api',
      JWT_AUDIENCE: 'learnloop-api-v1',
      ACCESS_JWT_TTL_SECONDS: 900,
      JWT_CLOCK_TOLERANCE_SECONDS: 15,
      JWT_KEY_ID: 'test-key-1',
      JWT_SIGNING_SECRET: generateBase64UrlSigningKey32(),
    },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => FIXED_NOW,
  });

  const app = express();
  runtime.registerPreBodyMiddleware(app);
  runtime.registerRoutes(app);
  await runtime.close();
});
