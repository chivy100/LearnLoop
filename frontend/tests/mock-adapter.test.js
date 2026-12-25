import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import { createMockAdapter } from '../src/api/mock-adapter.js';

function requestConfig(path) {
  return { url: path, baseURL: '/api/v1', method: 'post', data: '{}' };
}

test('development mock can model validation, unauthorized, forbidden, expired session, and network failures', async () => {
  const scenarios = new Map([
    ['/register', { type: 'error', status: 422, code: 'VALIDATION_ERROR' }],
    ['/private', { type: 'error', status: 401, code: 'UNAUTHORIZED' }],
    ['/forbidden', { type: 'error', status: 403, code: 'FORBIDDEN' }],
    ['/expired', { type: 'error', status: 401, code: 'SESSION_EXPIRED' }],
    ['/offline', { type: 'network' }],
  ]);
  const adapter = createMockAdapter(axios, {
    latencyMs: 0,
    scenarioForRequest: ({ path }) => scenarios.get(path),
  });

  for (const [path, expectedStatus, expectedCode] of [
    ['/register', 422, 'VALIDATION_ERROR'],
    ['/private', 401, 'UNAUTHORIZED'],
    ['/forbidden', 403, 'FORBIDDEN'],
    ['/expired', 401, 'SESSION_EXPIRED'],
  ]) {
    await assert.rejects(adapter(requestConfig(path)), (error) =>
      error.response?.status === expectedStatus && error.response.data.error.code === expectedCode,
    );
  }
  await assert.rejects(adapter(requestConfig('/offline')), (error) => error.code === axios.AxiosError.ERR_NETWORK);
});

test('audit mock keeps Platform and Organization scopes separate and returns only viewer DTO fields', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const login = async (email) => adapter({ url: '/auth/login', baseURL: '/api/v1', method: 'post', data: JSON.stringify({ email, password: 'fixture-only' }) });
  const platformPath = '/platform-admin/audit-logs';
  const orgPath = '/orgs/11111111-1111-4111-8111-111111111111/audit-logs';

  await login('org-admin@example.test');
  const org = await adapter({ url: orgPath, baseURL: '/api/v1', method: 'get' });
  assert.equal(org.data.data[0].actionType, 'ORG_MEMBER_DIRECT_ASSIGNMENT');
  assert.equal(Object.hasOwn(org.data.data[0], 'actorUserId'), false);
  await assert.rejects(adapter({ url: platformPath, baseURL: '/api/v1', method: 'get' }), (error) => error.response?.status === 403);
  const roster = await adapter({ url: '/orgs/11111111-1111-4111-8111-111111111111/members?limit=20&offset=0', baseURL: '/api/v1', method: 'get' });
  assert.equal(roster.data.data[0].email, 'learner@example.test');
  const update = await adapter({ url: '/orgs/11111111-1111-4111-8111-111111111111/members/7/roles', baseURL: '/api/v1', method: 'patch', data: JSON.stringify({ roles: ['learner', 'mentor'], reason: 'Fixture update.' }) });
  assert.deepEqual(update.data.data.roles, ['LEARNER', 'MENTOR']);

  await login('platform-admin@example.test');
  const platform = await adapter({ url: platformPath, baseURL: '/api/v1', method: 'get' });
  assert.equal(platform.data.data[0].actionType, 'PLATFORM_ORG_STATUS_CHANGED');
  await assert.rejects(adapter({ url: orgPath, baseURL: '/api/v1', method: 'get' }), (error) => error.response?.status === 403);
});

test('mock adapter enforces Q1 org approval, moderator grants, last-admin guards, and self-delete CSRF/closure', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const req = (method, url, data, headers = {}) => adapter({
    url,
    baseURL: '/api/v1',
    method,
    headers,
    ...(data !== undefined ? { data: JSON.stringify(data) } : {}),
  });

  await req('post', '/auth/login', { email: 'platform-admin@example.test', password: 'fixture-only' });
  const created = await req('post', '/admin/orgs', { name: 'Academy Beta', stepUpPassword: 'fixture-only' });
  assert.equal(created.data.data.status, 'draft');
  const orgId = created.data.data.organizationId;

  await assert.rejects(
    req('patch', `/admin/orgs/${orgId}/status`, { status: 'approved', reason: 'Too early', stepUpPassword: 'fixture-only' }),
    (error) => error.response?.status === 409 && error.response.data.error.code === 'ORG_ADMIN_REQUIRED',
  );
  const assigned = await req('post', `/admin/orgs/${orgId}/org-admins`, {
    userId: '44444444-4444-4444-8444-444444444444',
    stepUpPassword: 'fixture-only',
  });
  assert.equal(assigned.data.data.roleCode, 'ORG_ADMIN');
  const approved = await req('patch', `/admin/orgs/${orgId}/status`, { status: 'approved', reason: 'Admin ready', stepUpPassword: 'fixture-only' });
  assert.equal(approved.data.data.status, 'approved');
  const suspended = await req('patch', `/admin/orgs/${orgId}/status`, { status: 'suspended', reason: 'Maintenance', stepUpPassword: 'fixture-only' });
  assert.equal(suspended.data.data.status, 'suspended');

  await assert.rejects(
    req('patch', '/admin/users/33333333-3333-4333-8333-333333333333/platform-roles', {
      action: 'grant', roleCode: 'PLATFORM_MODERATOR', reason: 'No self grant', stepUpPassword: 'fixture-only',
    }),
    (error) => error.response?.status === 403 && error.response.data.error.code === 'SELF_ELEVATION_FORBIDDEN',
  );
  const granted = await req('patch', '/admin/users/44444444-4444-4444-8444-444444444444/platform-roles', {
    action: 'grant', roleCode: 'PLATFORM_MODERATOR', reason: 'Queue duty', stepUpPassword: 'fixture-only',
  });
  assert.equal(granted.data.data.status, 'active');
  const revoked = await req('patch', '/admin/users/44444444-4444-4444-8444-444444444444/platform-roles', {
    action: 'revoke', roleCode: 'PLATFORM_MODERATOR', reason: 'Duty ended', stepUpPassword: 'fixture-only',
  });
  assert.equal(revoked.data.data.status, 'revoked');

  await assert.rejects(
    req('patch', '/admin/users/33333333-3333-4333-8333-333333333333/status', {
      status: 'suspended', reason: 'Sole admin', stepUpPassword: 'fixture-only',
    }),
    (error) => error.response?.status === 409 && error.response.data.error.code === 'LAST_PLATFORM_ADMIN_PROTECTED',
  );

  await req('post', '/auth/login', { email: 'org-admin@example.test', password: 'fixture-only' });
  await assert.rejects(
    req('post', '/users/me/delete-request', { confirmation: true, currentPassword: 'fixture-only' }),
    (error) => error.response?.status === 403 && error.response.data.error.code === 'CSRF_HEADER_MISSING',
  );
  await assert.rejects(
    req('post', '/users/me/delete-request', { confirmation: true, currentPassword: 'fixture-only' }, { 'X-CSRF-Protection': '1' }),
    (error) => error.response?.status === 409 && error.response.data.error.code === 'LAST_ADMIN_PROTECTED',
  );

  await req('post', '/auth/login', { email: 'learner@example.test', password: 'fixture-only' });
  const closed = await req('post', '/users/me/delete-request', { confirmation: true, currentPassword: 'fixture-only' }, { 'X-CSRF-Protection': '1' });
  assert.equal(closed.data.data.status, 'disabled_pseudonymized');
  await assert.rejects(
    req('post', '/auth/login', { email: 'learner@example.test', password: 'fixture-only' }),
    (error) => error.response?.status === 401 && error.response.data.error.code === 'INVALID_CREDENTIALS',
  );
});

test('POST /admin/market/taxonomy/proposals/ai-suggest enforces authz, validates payload, supports deterministic suggestions/fallback, and does not mutate taxonomy', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const call = (method, path, data) => adapter({
    url: path,
    baseURL: '/api/v1',
    method,
    data: data === undefined ? undefined : JSON.stringify(data),
  });

  await assert.rejects(
    call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['JS'] }),
    (error) => error.response?.status === 401 && error.response.data.error.code === 'UNAUTHORIZED',
  );

  await call('post', '/auth/login', { email: 'learner@example.test', password: 'pw' });
  await assert.rejects(
    call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['JS'] }),
    (error) => error.response?.status === 403 && error.response.data.error.code === 'FORBIDDEN',
  );

  await call('post', '/auth/login', { email: 'platform-admin@example.test', password: 'pw' });
  const beforeCatalog = (await call('get', '/market/taxonomy')).data.data;
  const beforeProposals = (await call('get', '/admin/market/taxonomy/proposals')).data.data;

  const ready = (await call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['JS', 'MLOps Engineer', 'Barista'] })).data.data;
  assert.equal(ready.status, 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW');
  assert.equal(ready.adapterMode, 'mock_deterministic');
  assert.deepEqual(ready.suggestions.map((item) => item.suggestedAction), ['MAP_ALIAS', 'NEW_CANONICAL_IT', 'OUT_OF_IT_SCOPE']);

  const fallback = (await call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['Unknown Framework XYZ'] })).data.data;
  assert.equal(fallback.status, 'MANUAL_REVIEW_REQUIRED');
  assert.equal(fallback.reason, 'NO_DETERMINISTIC_FIXTURE');
  assert.deepEqual(fallback.terms, ['Unknown Framework XYZ']);
  assert.deepEqual(fallback.suggestions, []);

  await assert.rejects(
    call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['JS'], autoApprove: true }),
    (error) => error.response?.status === 422 && error.response.data.error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    call('post', '/admin/market/taxonomy/proposals/ai-suggest', { terms: ['JS', ' JS '] }),
    (error) => error.response?.status === 422 && error.response.data.error.code === 'VALIDATION_ERROR',
  );

  const afterCatalog = (await call('get', '/market/taxonomy')).data.data;
  const afterProposals = (await call('get', '/admin/market/taxonomy/proposals')).data.data;
  assert.deepEqual(afterCatalog, beforeCatalog);
  assert.deepEqual(afterProposals, beforeProposals);
});

test('regressions: alias DELETE dispatches, support-cases is not double-wrapped, and org-admin onboarding resolves active context', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const call = (method, path, data) => adapter({
    url: path,
    baseURL: '/api/v1',
    method,
    data: data === undefined ? undefined : JSON.stringify(data),
  });

  // 1. Market DELETE /market/taxonomy/admin/aliases/:id
  await call('post', '/auth/login', { email: 'platform-admin@example.test', password: 'pw' });
  const createdAlias = (await call('post', '/market/taxonomy/admin/aliases', { canonicalSkillId: '1', alias: 'JS' })).data.data;
  const deletedAlias = (await call('delete', `/market/taxonomy/admin/aliases/${createdAlias.id}`)).data.data;
  assert.deepEqual(deletedAlias, { id: createdAlias.id, deleted: true });

  // 2. Support GET /orgs/:orgId/support-cases envelope (data array + top-level pagination)
  await call('post', '/auth/login', { email: 'org-admin@example.test', password: 'pw' });
  const queueRes = await call('get', '/orgs/11111111-1111-4111-8111-111111111111/support-cases?limit=10');
  assert.equal(Array.isArray(queueRes.data.data), true);
  assert.equal(queueRes.data.pagination?.limit, 10);

  // 3. Onboarding /onboarding/active resolves org-admin active context (and still rejects unknown org)
  const onboardingRes = await call('get', '/onboarding/active?orgId=11111111-1111-4111-8111-111111111111');
  assert.equal(onboardingRes.data.data.context.organizationPublicId, '11111111-1111-4111-8111-111111111111');
  await assert.rejects(
    call('get', '/onboarding/active?orgId=mock-org-01'),
    (error) => error.response?.status === 404,
  );
});

test('GET/PATCH /growth/profile requires auth, validates visibility, and persists changes in mock adapter', async () => {
  const adapter = createMockAdapter(axios, { latencyMs: 0 });
  const call = (method, path, data) => adapter({
    url: path,
    baseURL: '/api/v1',
    method,
    data: data === undefined ? undefined : JSON.stringify(data),
  });

  await assert.rejects(
    call('get', '/growth/profile'),
    (error) => error.response?.status === 401,
  );

  await call('post', '/auth/login', { email: 'learner@example.test', password: 'pw' });
  const initial = (await call('get', '/growth/profile')).data.data;
  assert.equal(initial.headlineVisibility, 'private');

  await assert.rejects(
    call('patch', '/growth/profile', { headlineVisibility: 'invalid_scope' }),
    (error) => error.response?.status === 422,
  );

  const patched = (await call('patch', '/growth/profile', {
    headline: 'Updated Full-Stack Learner',
    bio: 'Updated synthetic bio',
    headlineVisibility: 'org_reviewers',
    bioVisibility: 'private',
  })).data.data;
  assert.equal(patched.headline, 'Updated Full-Stack Learner');
  assert.equal(patched.headlineVisibility, 'org_reviewers');

  const reloaded = (await call('get', '/growth/profile')).data.data;
  assert.deepEqual(reloaded, patched);
});
