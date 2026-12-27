import assert from 'node:assert/strict';
import test from 'node:test';
import { EducationError } from '../../src/modules/education/education-errors.js';
import { registerEducationRoutes } from '../../src/modules/education/education.routes.js';

const VALID_ORG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');

function createMockRouter() {
  const routes = [];
  const register = (method) => (path, ...handlers) => {
    routes.push({ method, path, handlers });
  };
  return {
    routes,
    get: register('GET'),
    post: register('POST'),
    patch: register('PATCH'),
  };
}

function createMockRes() {
  const state = { statusCode: null, body: null };
  return {
    state,
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(payload) {
      state.body = payload;
      return this;
    },
    on() {
      return this;
    },
  };
}

async function runRouteHandlers(handlers, req, res) {
  let forwardedError = null;
  for (const handler of handlers) {
    let proceeded = false;
    await handler(req, res, (err) => {
      if (err) {
        forwardedError = err;
      } else {
        proceeded = true;
      }
    });
    if (forwardedError) return { error: forwardedError };
    if (res.state.statusCode !== null) return { error: null };
    if (!proceeded) break;
  }
  return { error: forwardedError };
}

function createStubServices({ failWith = null } = {}) {
  const calls = [];
  const record = (name, result) => async (args) => {
    calls.push({ name, args });
    if (failWith) throw failWith;
    return result;
  };
  return {
    calls,
    analyticsService: {
      getReport: record('analytics.getReport', { reportCode: 'COHORT_PULSE_CONFIDENCE', cells: [] }),
      getTopics: record('analytics.getTopics', { reportCode: 'COHORT_FEEDBACK_TOPICS', cells: [] }),
      persistProposalSnapshot: record('analytics.persistProposalSnapshot', { id: '1', suppressionState: 'visible' }),
    },
    proposalsService: {
      list: record('proposals.list', [{ id: '1' }]),
      getById: record('proposals.getById', { id: '1' }),
      create: record('proposals.create', { id: '2', status: 'draft' }),
      transition: record('proposals.transition', { id: '2', status: 'under_review' }),
    },
    yswdService: {
      list: record('yswd.list', [{ id: '1' }]),
      create: record('yswd.create', { id: '2', status: 'received' }),
      update: record('yswd.update', { id: '2', status: 'action_taken' }),
    },
  };
}

function sendSuccessStub(res, { statusCode = 200, data, requestId = 'unknown', now = () => new Date() }) {
  return res.status(statusCode).json({
    data,
    meta: { requestId, timestampUtc: now().toISOString() },
  });
}

test('registerEducationRoutes mounts exactly 15 routes and omits', () => {
  const router = createMockRouter();
  const services = createStubServices();
  const authenticate = (_req, _res, next) => next();
  const requireJson = (_req, _res, next) => next();

  registerEducationRoutes(router, {
    ...services,
    authenticateMiddleware: authenticate,
    requireJsonContentType: requireJson,
    sendSuccess: sendSuccessStub,
    AppError: EducationError,
    rateLimiter: null,
    now: () => FIXED_NOW,
  });

  const registered = router.routes.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(registered, [
    'GET /:orgId/education/reports',
    'GET /:orgId/education/topics',
    'POST /:orgId/education/snapshots',
    'GET /:orgId/education/snapshots',
    'GET /:orgId/education/report-cohorts',
    'GET /:orgId/improvement-proposals',
    'GET /:orgId/improvement-proposals/:proposalId',
    'POST /:orgId/improvement-proposals',
    'POST /:orgId/improvement-proposals/:proposalId/reviews',
    'POST /:orgId/improvement-proposals/:proposalId/progress',
    'POST /:orgId/improvement-proposals/:proposalId/owner',
    'PATCH /:orgId/improvement-proposals/:proposalId',
    'GET /:orgId/you-said-we-did',
    'POST /:orgId/you-said-we-did',
    'PATCH /:orgId/you-said-we-did/:itemId',
  ]);
  // Verify no hierarchy/assignment CRUD endpoints are mounted.
  assert.equal(registered.some((entry) => /programs|education\/cohorts|assignments|hierarchy/i.test(entry)), false);
});

test('all routes enforce guard ordering, param/body forwarding, sendSuccess status/envelope, and error forwarding', async () => {
  const router = createMockRouter();
  const services = createStubServices();
  const guardTrace = [];

  const authenticate = (req, _res, next) => {
    guardTrace.push('auth');
    req.auth = { userId: 1, tokenVersion: '1' };
    next();
  };
  const rateLimiter = (_req, _res, next) => {
    guardTrace.push('rateLimit');
    next();
  };
  const requireJson = (_req, _res, next) => {
    guardTrace.push('requireJson');
    next();
  };

  registerEducationRoutes(router, {
    ...services,
    authenticateMiddleware: authenticate,
    requireJsonContentType: requireJson,
    sendSuccess: sendSuccessStub,
    AppError: EducationError,
    rateLimiter,
    now: () => FIXED_NOW,
  });

  const cases = [
    {
      method: 'GET',
      path: '/:orgId/education/reports',
      serviceCall: 'analytics.getReport',
      status: 200,
      hasJsonGuard: false,
      req: { params: { orgId: VALID_ORG_ID }, query: { reportCode: 'COHORT_PULSE_CONFIDENCE', periodBucket: '2026-11' }, requestId: REQUEST_ID },
    },
    {
      method: 'GET',
      path: '/:orgId/education/topics',
      serviceCall: 'analytics.getTopics',
      status: 200,
      hasJsonGuard: false,
      req: { params: { orgId: VALID_ORG_ID }, query: { periodBucket: '2026-11' }, requestId: REQUEST_ID },
    },
    {
      method: 'POST',
      path: '/:orgId/education/snapshots',
      serviceCall: 'analytics.persistProposalSnapshot',
      status: 201,
      hasJsonGuard: true,
      req: { params: { orgId: VALID_ORG_ID }, body: { reportCode: 'COHORT_PULSE_CONFIDENCE', periodBucket: '2026-11' }, requestId: REQUEST_ID },
    },
    {
      method: 'GET',
      path: '/:orgId/improvement-proposals',
      serviceCall: 'proposals.list',
      status: 200,
      hasJsonGuard: false,
      req: { params: { orgId: VALID_ORG_ID }, query: { status: 'draft' }, requestId: REQUEST_ID },
    },
    {
      method: 'GET',
      path: '/:orgId/improvement-proposals/:proposalId',
      serviceCall: 'proposals.getById',
      status: 200,
      hasJsonGuard: false,
      req: { params: { orgId: VALID_ORG_ID, proposalId: '42' }, requestId: REQUEST_ID },
    },
    {
      method: 'POST',
      path: '/:orgId/improvement-proposals',
      serviceCall: 'proposals.create',
      status: 201,
      hasJsonGuard: true,
      req: { params: { orgId: VALID_ORG_ID }, body: { title: 'T', problemSummary: 'P', evidenceSummary: 'E' }, requestId: REQUEST_ID },
    },
    {
      method: 'PATCH',
      path: '/:orgId/improvement-proposals/:proposalId',
      serviceCall: 'proposals.transition',
      status: 200,
      hasJsonGuard: true,
      req: { params: { orgId: VALID_ORG_ID, proposalId: '42' }, body: { status: 'under_review' }, requestId: REQUEST_ID },
    },
    {
      method: 'GET',
      path: '/:orgId/you-said-we-did',
      serviceCall: 'yswd.list',
      status: 200,
      hasJsonGuard: false,
      req: { params: { orgId: VALID_ORG_ID }, query: { status: 'received' }, requestId: REQUEST_ID },
    },
    {
      method: 'POST',
      path: '/:orgId/you-said-we-did',
      serviceCall: 'yswd.create',
      status: 201,
      hasJsonGuard: true,
      req: { params: { orgId: VALID_ORG_ID }, body: { summaryHeadline: 'More labs' }, requestId: REQUEST_ID },
    },
    {
      method: 'PATCH',
      path: '/:orgId/you-said-we-did/:itemId',
      serviceCall: 'yswd.update',
      status: 200,
      hasJsonGuard: true,
      req: { params: { orgId: VALID_ORG_ID, itemId: '7' }, body: { status: 'action_taken', actionOrReason: 'Added labs' }, requestId: REQUEST_ID },
    },
  ];

  for (const tc of cases) {
    guardTrace.length = 0;
    services.calls.length = 0;
    const route = router.routes.find((r) => r.method === tc.method && r.path === tc.path);
    assert.ok(route, `Missing route ${tc.method} ${tc.path}`);
    assert.equal(route.handlers[0], authenticate);
    assert.equal(route.handlers[2], rateLimiter);
    if (tc.hasJsonGuard) {
      assert.equal(route.handlers[3], requireJson);
    }

    const res = createMockRes();
    const outcome = await runRouteHandlers(route.handlers, { ...tc.req }, res);
    assert.equal(outcome.error, null);
    assert.deepEqual(guardTrace, tc.hasJsonGuard ? ['auth', 'rateLimit', 'requireJson'] : ['auth', 'rateLimit']);
    assert.equal(services.calls.length, 1);
    assert.equal(services.calls[0].name, tc.serviceCall);
    assert.equal(services.calls[0].args.organizationId, VALID_ORG_ID);
    assert.equal(res.state.statusCode, tc.status);
    assert.equal(res.state.body.meta.requestId, REQUEST_ID);
    assert.equal(res.state.body.meta.timestampUtc, FIXED_NOW.toISOString());
    assert.ok('data' in res.state.body);
  }

  // Invalid non-UUID orgId returns 404 RESOURCE_NOT_FOUND before rateLimiter or handler.
  guardTrace.length = 0;
  services.calls.length = 0;
  const reportsRoute = router.routes[0];
  const badOrgRes = createMockRes();
  const badOrgOutcome = await runRouteHandlers(reportsRoute.handlers, { params: { orgId: 'not-a-uuid' } }, badOrgRes);
  assert.ok(badOrgOutcome.error instanceof EducationError);
  assert.equal(badOrgOutcome.error.statusCode, 404);
  assert.equal(badOrgOutcome.error.code, 'RESOURCE_NOT_FOUND');
  assert.deepEqual(guardTrace, ['auth']);
  assert.equal(services.calls.length, 0);

  // Async service errors are forwarded to Express error middleware via next(err).
  const boom = new EducationError({ statusCode: 422, code: 'SUPPRESSED_COHORT_CANNOT_LINK', message: 'Suppressed' });
  const failingRouter = createMockRouter();
  registerEducationRoutes(failingRouter, {
    ...createStubServices({ failWith: boom }),
    authenticateMiddleware: authenticate,
    requireJsonContentType: requireJson,
    sendSuccess: sendSuccessStub,
    AppError: EducationError,
    rateLimiter: null,
    now: () => FIXED_NOW,
  });
  const createProposalRoute = failingRouter.routes.find((r) => r.method === 'POST' && r.path === '/:orgId/improvement-proposals');
  const errOutcome = await runRouteHandlers(createProposalRoute.handlers, { params: { orgId: VALID_ORG_ID }, body: {} }, createMockRes());
  assert.equal(errOutcome.error, boom);
});
