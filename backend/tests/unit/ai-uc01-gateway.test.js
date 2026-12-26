import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createFoundationApp } from '../../src/http/app.js';
import { createTaxonomyProposalsRouter } from '../../src/modules/market/taxonomy.routes.js';
import { createTaxonomyService } from '../../src/modules/market/taxonomy.service.js';
import {
  createAiUc01Gateway,
  createMockDeterministicAiUc01Adapter,
} from '../../src/modules/ai-governance-gateway/ai-uc01-gateway.js';

const requestId = '9b0ac53d-8d0d-4e9a-8f34-4a91890421fc';
const catalog = [{ id: 12, code: 'react', name: 'React', kind: 'SKILL', itDomain: 'ai_data' }];
const fixture = {
  rawTerm: 'React.js',
  suggestedAction: 'MAP_ALIAS',
  targetCanonicalId: 12,
  proposedName: null,
  itDomain: 'AI_DATA',
  confidenceTier: 'HIGH',
  rationale: 'The exact target identifier is present in the supplied canonical catalog.',
};

function createGateway({ adapter = createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }), access = true } = {}) {
  const events = [];
  const gateway = createAiUc01Gateway({
    async authorizePlatformAdmin(actorUserId) {
      events.push(`auth:${actorUserId}`);
      if (!access) throw Object.assign(new Error('denied'), { statusCode: 403, code: 'FORBIDDEN' });
    },
    async loadCanonicalCatalog() {
      events.push('catalog');
      return catalog;
    },
    adapter,
  });
  return { gateway, events };
}

test('authorizes before loading canonical context and returns only grounded fixture suggestions', async () => {
  const { gateway, events } = createGateway();
  const result = await gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] });
  assert.deepEqual(events, ['auth:7', 'catalog']);
  assert.equal(result.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');
  assert.equal(result.adapterMode, 'mock_deterministic');
  assert.equal(result.suggestions[0].targetCanonicalId, 12);
});

test('denied caller cannot load taxonomy context or reach adapter', async () => {
  let adapterCalls = 0;
  const adapter = { async generate() { adapterCalls += 1; return { items: [fixture] }; } };
  const { gateway, events } = createGateway({ adapter, access: false });
  await assert.rejects(
    gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] }),
    (error) => error.code === 'FORBIDDEN',
  );
  assert.deepEqual(events, ['auth:7']);
  assert.equal(adapterCalls, 0);
});

test('invalid request ID is rejected before authorization or taxonomy context access', async () => {
  const { gateway, events } = createGateway();
  await assert.rejects(
    gateway.suggest({ actorUserId: 7, requestId: 'not-a-uuid', terms: ['React.js'] }),
    (error) => error.code === 'VALIDATION_ERROR',
  );
  assert.deepEqual(events, []);
});

test('unavailable canonical catalog falls back without invoking the adapter', async () => {
  let adapterCalls = 0;
  const adapter = { async generate() { adapterCalls += 1; return { items: [fixture] }; } };
  const gateway = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { throw new Error('catalog unavailable'); },
    adapter,
  });
  const result = await gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] });
  assert.equal(result.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(result.reason, 'CANONICAL_CATALOG_UNAVAILABLE');
  assert.equal(adapterCalls, 0);
});

test('missing fixture and adapter failure fall back to manual review without mutation', async () => {
  const empty = createMockDeterministicAiUc01Adapter();
  const missing = createGateway({ adapter: empty });
  assert.deepEqual(await missing.gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] }), {
    status: 'MANUAL_REVIEW_REQUIRED',
    reason: 'NO_DETERMINISTIC_FIXTURE',
    terms: ['React.js'],
    suggestions: [],
  });

  const failing = createGateway({ adapter: { async generate() { throw new Error('offline'); } } });
  const failed = await failing.gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] });
  assert.equal(failed.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(failed.reason, 'ADAPTER_UNAVAILABLE');
});

test('ungrounded fixture output is rejected and duplicate/raw oversized terms fail before context load', async () => {
  const ungrounded = createGateway({ adapter: createMockDeterministicAiUc01Adapter({
    fixtures: [{ ...fixture, targetCanonicalId: 999 }],
  }) });
  const rejected = await ungrounded.gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] });
  assert.equal(rejected.reason, 'OUTPUT_REJECTED');

  const { gateway, events } = createGateway();
  await assert.rejects(gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js', 'React.js'] }), /unique/);
  await assert.rejects(gateway.suggest({ actorUserId: 7, requestId, terms: ['x'.repeat(121)] }), /invalid/);
  assert.deepEqual(events, []);
});

test('invocationLogger records minimal status and latency for success, fallback_deterministic, validation_failed, and error without prompt/PII leakage', async () => {
  const logs = [];
  let tick = 100;
  const now = () => {
    const current = tick;
    tick += 17;
    return current;
  };
  const invocationLogger = {
    async record(entry) {
      logs.push(entry);
    },
  };

  const successGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return catalog; },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger,
    now,
  });
  const okRes = await successGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(okRes.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');

  const missingFixtureGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return catalog; },
    adapter: createMockDeterministicAiUc01Adapter(),
    invocationLogger,
    now,
  });
  const fallbackRes = await missingFixtureGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(fallbackRes.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(fallbackRes.reason, 'NO_DETERMINISTIC_FIXTURE');

  const adapterThrowGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return catalog; },
    adapter: { mode: 'mock_deterministic', async generate() { throw new Error('boom'); } },
    invocationLogger,
    now,
  });
  const throwRes = await adapterThrowGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(throwRes.reason, 'ADAPTER_UNAVAILABLE');

  const badOutputGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return catalog; },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [{ ...fixture, targetCanonicalId: 999 }] }),
    invocationLogger,
    now,
  });
  const badOutputRes = await badOutputGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(badOutputRes.reason, 'OUTPUT_REJECTED');

  const badCatalogGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return [{ id: 12, code: 'react', name: 'React', kind: 'INVALID', itDomain: 'ai_data' }]; },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger,
    now,
  });
  const badCatalogRes = await badCatalogGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(badCatalogRes.reason, 'INPUT_CONTEXT_REJECTED');

  const catalogErrorGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { throw new Error('db down'); },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger,
    now,
  });
  const errorRes = await catalogErrorGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(errorRes.reason, 'CANONICAL_CATALOG_UNAVAILABLE');

  assert.deepEqual(logs.map((entry) => entry.status), [
    'success',
    'fallback_deterministic',
    'fallback_deterministic',
    'validation_failed',
    'validation_failed',
    'error',
  ]);
  for (const entry of logs) {
    assert.deepEqual(Object.keys(entry).sort(), ['actorUserId', 'latencyMs', 'providerMode', 'requestId', 'status']);
    assert.equal(entry.requestId, requestId);
    assert.equal(entry.actorUserId, '42');
    assert.equal(entry.providerMode, 'mock_deterministic');
    assert.equal(entry.latencyMs, 17);
  }
  assert.equal(JSON.stringify(logs).includes('React.js'), false);

  const failingLoggerGw = createAiUc01Gateway({
    async authorizePlatformAdmin() {},
    async loadCanonicalCatalog() { return catalog; },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger: { async record() { throw new Error('log write failed'); } },
    now,
  });
  const logFailRes = await failingLoggerGw.suggest({ actorUserId: 42, requestId, terms: ['React.js'] });
  assert.equal(logFailRes.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(logFailRes.reason, 'INVOCATION_LOG_UNAVAILABLE');
});

test('unauthorized caller does not trigger invocationLogger', async () => {
  let logCalls = 0;
  const gateway = createAiUc01Gateway({
    async authorizePlatformAdmin() { throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'denied' }); },
    async loadCanonicalCatalog() { return catalog; },
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger: { async record() { logCalls += 1; } },
  });
  await assert.rejects(gateway.suggest({ actorUserId: 7, requestId, terms: ['React.js'] }), (err) => err.code === 'FORBIDDEN');
  assert.equal(logCalls, 0);
});

test('taxonomyService.suggestTaxonomyProposals enforces authz, strict validation, GATEWAY_NOT_CONFIGURED, and zero mutations', async () => {
  const mutations = [];
  const repository = {
    async withRead(cb) { return cb({}); },
    async withPlatformAdmin(actorId, cb) {
      if (actorId == null) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
      if (String(actorId) !== 'admin-1') throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
      return cb({}, String(actorId));
    },
    async createRole() { mutations.push('createRole'); },
    async createSkill() { mutations.push('createSkill'); },
    async addAlias() { mutations.push('addAlias'); },
    async createProposal() { mutations.push('createProposal'); },
    async reviewProposal() { mutations.push('reviewProposal'); },
  };
  const auditWriter = { async record() { mutations.push('audit'); } };

  const unconfiguredService = createTaxonomyService({ repository, auditWriter, aiUc01Gateway: null });
  await assert.rejects(
    unconfiguredService.suggestTaxonomyProposals({ authContext: { userId: 'learner-1' }, requestId, payload: { terms: ['React.js'] } }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );
  const fallback = await unconfiguredService.suggestTaxonomyProposals({
    authContext: { userId: 'admin-1' },
    requestId,
    payload: { terms: ['  React.js  '] },
  });
  assert.deepEqual(fallback, {
    status: 'MANUAL_REVIEW_REQUIRED',
    reason: 'GATEWAY_NOT_CONFIGURED',
    terms: ['React.js'],
    suggestions: [],
  });

  const { gateway } = createGateway();
  const configuredService = createTaxonomyService({ repository, auditWriter, aiUc01Gateway: gateway });
  const ok = await configuredService.suggestTaxonomyProposals({
    authContext: { userId: 'admin-1' },
    requestId,
    payload: { terms: ['  React.js '] },
  });
  assert.equal(ok.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');
  assert.equal(ok.suggestions[0].targetCanonicalId, 12);

  await assert.rejects(
    configuredService.suggestTaxonomyProposals({ authContext: { userId: 'admin-1' }, requestId, payload: { terms: ['React.js'], autoApprove: true } }),
    (err) => err instanceof AppError && err.statusCode === 422,
  );
  await assert.rejects(
    configuredService.suggestTaxonomyProposals({ authContext: { userId: 'admin-1' }, requestId, payload: { terms: [] } }),
    (err) => err instanceof AppError && err.statusCode === 422,
  );
  await assert.rejects(
    configuredService.suggestTaxonomyProposals({ authContext: { userId: 'admin-1' }, requestId, payload: { terms: ['React.js', ' React.js '] } }),
    (err) => err instanceof AppError && err.statusCode === 422,
  );
  assert.deepEqual(mutations, []);
});

test('POST /api/v1/admin/market/taxonomy/proposals/ai-suggest enforces 401/403/400/422 and never mutates taxonomy', async (t) => {
  const mutations = [];
  const logs = [];
  const repository = {
    async withRead(cb) { return cb({}); },
    async withPlatformAdmin(actorId, cb) {
      if (actorId == null) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      if (String(actorId) !== '7') throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Platform Admin access is required' });
      return cb({}, String(actorId));
    },
    async createRole() { mutations.push('createRole'); },
    async createSkill() { mutations.push('createSkill'); },
    async addAlias() { mutations.push('addAlias'); },
    async createProposal() { mutations.push('createProposal'); },
    async reviewProposal() { mutations.push('reviewProposal'); },
  };
  const auditWriter = { async record() { mutations.push('audit'); } };
  const aiUc01Gateway = createAiUc01Gateway({
    authorizePlatformAdmin: (actorUserId) => repository.withPlatformAdmin(actorUserId, async () => true),
    loadCanonicalCatalog: async () => catalog,
    adapter: createMockDeterministicAiUc01Adapter({ fixtures: [fixture] }),
    invocationLogger: { async record(entry) { logs.push(entry); } },
  });
  const service = createTaxonomyService({ repository, auditWriter, aiUc01Gateway });

  const app = createFoundationApp({
    config: { APP_ENV: 'test', TRUST_PROXY: false },
    registerRoutes(application) {
      application.use('/api/v1/admin/market/taxonomy/proposals', createTaxonomyProposalsRouter({
        service,
        authenticateMiddleware(req, _res, next) {
          const role = req.headers['x-test-role'];
          if (!role) return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' }));
          req.auth = { userId: role === 'admin' ? 7 : 99, platformRoles: role === 'admin' ? ['platform_admin'] : ['learner'] };
          return next();
        },
      }));
    },
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/admin/market/taxonomy/proposals/ai-suggest`;

  const unauthRes = await fetch(baseUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ terms: ['React.js'] }) });
  assert.equal(unauthRes.status, 401);

  const nonAdminRes = await fetch(baseUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': 'learner' }, body: JSON.stringify({ terms: ['React.js'] }) });
  assert.equal(nonAdminRes.status, 403);

  const badJsonRes = await fetch(baseUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': 'admin' }, body: '{bad-json' });
  assert.equal(badJsonRes.status, 400);

  const unknownKeyRes = await fetch(baseUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': 'admin' }, body: JSON.stringify({ terms: ['React.js'], approve: true }) });
  assert.equal(unknownKeyRes.status, 422);

  const okRes = await fetch(baseUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': 'admin' }, body: JSON.stringify({ terms: ['React.js'] }) });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.data.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');
  assert.equal(okBody.data.adapterMode, 'mock_deterministic');
  assert.equal(okBody.data.suggestions[0].targetCanonicalId, 12);

  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'success');
  assert.deepEqual(mutations, []);
});
