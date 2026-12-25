import assert from 'node:assert/strict';
import test from 'node:test';
import { createServerRuntime } from '../../src/server.js';

function runtimeEnv() {
  return {
    NODE_ENV: 'development', APP_ENV: 'development', HOST: '127.0.0.1', PORT: '3000', TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173', MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3307',
    MYSQL_USER: 'synthetic_app', MYSQL_PASSWORD: 'synthetic-only-test-secret', MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_CONNECTION_LIMIT: '2', MYSQL_SSL_CA: 'C:/not-read/ca.pem', MYSQL_TLS_SERVER_NAME: 'mysql.example.test',
    ACCESS_JWT_TTL_SECONDS: '900', REFRESH_IDLE_TTL_SECONDS: '3600', REFRESH_ABSOLUTE_TTL_SECONDS: '7200',
    JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE', MAIL_TRANSPORT_MODE: 'disabled',
    AI_PROVIDER_MODE: 'mock_deterministic', AI_UC_03_ENABLED: 'false', HTTP_DEFAULT_PAGE_SIZE: '20',
    HTTP_MAX_PAGE_SIZE: '100', JSON_BODY_LIMIT_BYTES: '262144', LOG_LEVEL: 'error',
  };
}

test('default runtime mounts Platform Admin read/mutation and Account Owner routes with pre-body IP limiters', async () => {
  const runtime = createServerRuntime({ rawEnv: runtimeEnv() });
  await new Promise((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  try {
    const list = await fetch(`${base}/api/v1/admin/orgs`);
    assert.equal(list.status, 401);
    assert.notEqual(list.status, 404);
    const adminMutation = await fetch(`${base}/api/v1/admin/orgs`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }, body: '{' });
    assert.equal(adminMutation.status, 401);
    assert.notEqual(adminMutation.status, 400);
    const accountClosure = await fetch(`${base}/api/v1/users/me/delete-request`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173', 'x-csrf-protection': '1' }, body: '{}' });
    assert.equal(accountClosure.status, 401);
    const orgAudit = await fetch(`${base}/api/v1/orgs/11111111-1111-4111-8111-111111111111/audit-logs`);
    assert.equal(orgAudit.status, 401);
    const platformAudit = await fetch(`${base}/api/v1/platform-admin/audit-logs`);
    assert.equal(platformAudit.status, 401);
    // mixed-case mutation paths bypass global JSON parser and hit IP limiter + auth (401, not 400 or 500).
    const mixedCaseClosure = await fetch(`${base}/api/v1/users/ME/delete-request?tab=security`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173', 'x-csrf-protection': '1' }, body: '{' });
    assert.equal(mixedCaseClosure.status, 401);
    const mixedCaseAdmin = await fetch(`${base}/api/v1/admin/ORGS?x=1`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }, body: '{' });
    assert.equal(mixedCaseAdmin.status, 401);
  } finally {
    await runtime.shutdown();
  }
});

test('createServerRuntime forwards accountClosureParticipants and rejects malformed participants fail-fast', async () => {
  const runtime = createServerRuntime({
    rawEnv: runtimeEnv(),
    accountClosureParticipants: [{ name: 'test-participant', execute: async () => {} }],
  });
  await runtime.shutdown();
  assert.throws(() => createServerRuntime({
    rawEnv: runtimeEnv(),
    accountClosureParticipants: [{ name: '', execute: async () => {} }],
  }), /named transaction participant callbacks/u);
});
