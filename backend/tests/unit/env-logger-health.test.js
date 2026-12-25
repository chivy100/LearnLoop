import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES, parseEnv } from '../../src/config/env.js';
import { createFoundationApp } from '../../src/http/app.js';
import { createLogger, redactValue } from '../../src/infra/logger.js';
import {
  bindGracefulShutdownSignals,
  createServerRuntime,
  startHttpServer,
  TOTAL_SHUTDOWN_DEADLINE_MS,
} from '../../src/server.js';

function validDevEnv(overrides = {}) {
  return {
    NODE_ENV: 'development',
    APP_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: '3000',
    TRUST_PROXY: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: '3307',
    MYSQL_USER: 'learnloop_dev_app',
    MYSQL_PASSWORD: 'local-synthetic-dev-password',
    MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_CONNECTION_LIMIT: '10',
    MYSQL_SSL_CA: 'C:/certs/mysql-ca.pem',
    MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    ACCESS_JWT_TTL_SECONDS: '900',
    REFRESH_IDLE_TTL_SECONDS: '604800',
    REFRESH_ABSOLUTE_TTL_SECONDS: '2592000',
    JWT_SIGNING_SECRET: 'ERERERERERERERERERERERERERERERERERERERERERE',
    MAIL_TRANSPORT_MODE: 'disabled',
    AI_PROVIDER_MODE: 'mock_deterministic',
    AI_UC_03_ENABLED: 'false',
    HTTP_DEFAULT_PAGE_SIZE: '20',
    HTTP_MAX_PAGE_SIZE: '100',
    JSON_BODY_LIMIT_BYTES: '262144',
    LOG_LEVEL: 'info',
    ...overrides,
  };
}

test('PURE UNIT] parseEnv validates valid development config and keeps AI_UC_03_ENABLED false by default', () => {
  const cfg = parseEnv(validDevEnv());
  assert.equal(cfg.MYSQL_PORT, 3307);
  assert.equal(cfg.TRUST_PROXY, false);
  assert.equal(cfg.AI_UC_03_ENABLED, false);
  assert.deepEqual(cfg.CORS_ALLOWED_ORIGINS, ['http://localhost:5173']);
});

test('PURE UNIT] TLS server identity must be configured as a DNS SAN name', () => {
  assert.throws(() => parseEnv(validDevEnv({ MYSQL_TLS_SERVER_NAME: '127.0.0.1' })), /must be a DNS SAN name/);
  assert.equal(parseEnv(validDevEnv()).MYSQL_TLS_SERVER_NAME, 'mysql80-2.local');
});

test('PURE UNIT] parseEnv fails fast on missing vars, wildcard CORS, origin path, demo_express, and staging placeholders', () => {
  assert.throws(() => parseEnv({}), (err) => err.code === 'ENV_VALIDATION_FAILED');
  assert.throws(() => parseEnv(validDevEnv({ CORS_ALLOWED_ORIGINS: '*' })), /wildcards/i);
  assert.throws(() => parseEnv(validDevEnv({ CORS_ALLOWED_ORIGINS: 'http://localhost:5173/' })), /trailing slash/i);
  assert.throws(() => parseEnv(validDevEnv({ MYSQL_DATABASE: 'demo_express' })), /Forbidden system or external database schema/);
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'production',
          NODE_ENV: 'production',
          MYSQL_PASSWORD: 'REPLACE_WITH_LOCAL_MYSQL_SECRET',
        }),
      ),
    /Placeholder MySQL credentials are forbidden/,
  );
  assert.throws(
    () => parseEnv(validDevEnv({ APP_ENV: 'test', AI_PROVIDER_MODE: 'live_api' })),
    /must not use live_api/,
  );

  // fixes the same JSON body limit in every environment.
  const omittedLimitDev = validDevEnv();
  delete omittedLimitDev.JSON_BODY_LIMIT_BYTES;
  const devCfg = parseEnv(omittedLimitDev);
  assert.equal(devCfg.JSON_BODY_LIMIT_BYTES, DEC_G5_03_JSON_BODY_LIMIT_BYTES);
  assert.equal(devCfg.JSON_BODY_LIMIT_PROVISIONAL, false);

  const prodWithoutLimit = validDevEnv({
    APP_ENV: 'production',
    NODE_ENV: 'production',
    CORS_ALLOWED_ORIGINS: 'https://learnloop.example.com',
    MYSQL_USER: 'learnloop_prod_app',
    MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
    JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
    MAIL_TRANSPORT_MODE: 'smtp',
    SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
    AI_PROVIDER_MODE: 'disabled',
  });
  delete prodWithoutLimit.JSON_BODY_LIMIT_BYTES;
  assert.equal(parseEnv(prodWithoutLimit).JSON_BODY_LIMIT_BYTES, DEC_G5_03_JSON_BODY_LIMIT_BYTES);
  assert.throws(() => parseEnv(validDevEnv({ JSON_BODY_LIMIT_BYTES: '131072' })), /fixes JSON_BODY_LIMIT_BYTES at 262144/);

  const stagingExplicit = validDevEnv({
    APP_ENV: 'staging',
    NODE_ENV: 'production',
    CORS_ALLOWED_ORIGINS: 'https://staging.learnloop.example.com',
    MYSQL_USER: 'learnloop_stg_app',
    MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
    JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
    JSON_BODY_LIMIT_BYTES: '262144',
  });
  const stgCfg = parseEnv(stagingExplicit);
  assert.equal(stgCfg.JSON_BODY_LIMIT_BYTES, DEC_G5_03_JSON_BODY_LIMIT_BYTES);
  assert.equal(stgCfg.JSON_BODY_LIMIT_PROVISIONAL, false);
  assert.equal(stgCfg.COOKIE_SECURE, true);

  // : Restored Wave 2A Staging/Production fail-fast guards
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'staging',
          NODE_ENV: 'production',
          CORS_ALLOWED_ORIGINS: 'http://staging.learnloop.example.com',
          MYSQL_USER: 'learnloop_stg_app',
          MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
          JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
        }),
      ),
    /https:\/\//i,
  );
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'production',
          NODE_ENV: 'production',
          CORS_ALLOWED_ORIGINS: 'http://learnloop.example.com',
          MYSQL_USER: 'learnloop_prod_app',
          MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
          JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
          MAIL_TRANSPORT_MODE: 'smtp',
          SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
          AI_PROVIDER_MODE: 'disabled',
        }),
      ),
    /https:\/\//i,
  );
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'production',
          NODE_ENV: 'production',
          CORS_ALLOWED_ORIGINS: 'https://learnloop.example.com',
          MYSQL_USER: 'learnloop_prod_app',
          MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
          JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
          MAIL_TRANSPORT_MODE: 'disabled',
          AI_PROVIDER_MODE: 'disabled',
        }),
      ),
    /MAIL_TRANSPORT_MODE|SMTP/i,
  );
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'production',
          NODE_ENV: 'production',
          CORS_ALLOWED_ORIGINS: 'https://learnloop.example.com',
          MYSQL_USER: 'learnloop_prod_app',
          MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
          JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
          MAIL_TRANSPORT_MODE: 'smtp',
          SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
          AI_PROVIDER_MODE: 'mock_deterministic',
        }),
      ),
    /AI_PROVIDER_MODE/i,
  );
  assert.throws(
    () =>
      parseEnv(
        validDevEnv({
          APP_ENV: 'development',
          NODE_ENV: 'production',
        }),
      ),
    /APP_ENV/i,
  );
});

test('IN-MEMORY MOCK HTTP] server runtime entrypoint fails fast on invalid env and serves /healthz without DB', async (t) => {
  assert.equal(TOTAL_SHUTDOWN_DEADLINE_MS, 30_000);
  assert.throws(() => createServerRuntime({ rawEnv: {} }), (err) => err.code === 'ENV_VALIDATION_FAILED');

  let databaseUp = true;
  const checkDatabase = async () => { if (!databaseUp) throw new Error('database down'); };
  const runtime = await startHttpServer({ rawEnv: validDevEnv(), listenPort: 0, checkDatabase });
  t.after(() => runtime.shutdown());

  const { port } = runtime.server.address();
  const healthRes = await fetch(`http://127.0.0.1:${port}/api/v1/healthz`);
  assert.equal(healthRes.status, 200);
  assert.deepEqual((await healthRes.json()).data, { status: 'ok' });
  const readinessRes = await fetch(`http://127.0.0.1:${port}/api/v1/readyz`);
  assert.equal(readinessRes.status, 200);
  assert.deepEqual((await readinessRes.json()).data, { status: 'ready' });
  assert.equal(runtime.isReady(), true);
  databaseUp = false;
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/readyz`)).status, 503);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/healthz`)).status, 200);

  // Direct Assignment is composed into the default server, but unauthenticated requests stop
  // before auth-context DB lookups and therefore this mount smoke test remains offline.
  const directAssignmentRes = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/11111111-1111-4111-8111-111111111111/members`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'learner@example.test', roles: ['learner'], reason: 'offline mount smoke' }),
  });
  assert.equal(directAssignmentRes.status, 401);
  assert.equal((await directAssignmentRes.json()).error.code, 'UNAUTHORIZED');

  // /api/v1/auth and /api/v1/me/contexts are mounted on the same default server runtime.
  const meContextsRes = await fetch(`http://127.0.0.1:${port}/api/v1/me/contexts`);
  assert.equal(meContextsRes.status, 401);
  assert.equal((await meContextsRes.json()).error.code, 'UNAUTHORIZED');

  const crossOriginLoginRes = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'x-csrf-protection': '1' },
    body: JSON.stringify({ email: 'learner@example.test', password: 'wrong-password' }),
  });
  assert.equal(crossOriginLoginRes.status, 403);

  const missingCsrfRefreshRes = await fetch(`http://127.0.0.1:${port}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173' },
  });
  assert.equal(missingCsrfRefreshRes.status, 403);

  // Default MAIL_TRANSPORT_MODE=disabled fails closed on /register without hitting MySQL.
  const disabledRegisterRes = await fetch(`http://127.0.0.1:${port}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
    body: JSON.stringify({
      displayName: 'Offline Test User',
      email: 'offline-test@example.test',
      password: 'ValidSyntheticPassword#2026!',
    }),
  });
  assert.equal(disabledRegisterRes.status, 503);
  assert.equal((await disabledRegisterRes.json()).error.code, 'SERVICE_UNAVAILABLE');

  // SMTP mode without a server, sender and public link must fail closed at startup.
  assert.throws(
    () => createServerRuntime({ rawEnv: validDevEnv({ MAIL_TRANSPORT_MODE: 'smtp' }) }),
    (err) => err.code === 'ENV_VALIDATION_FAILED',
  );
});

test('PURE UNIT & IN-MEMORY MOCK HTTP] dual local Origin allowlist accepts exact localhost/127.0.0.1 and rejects near-matches, wrong scheme/port, and prod local origins', async (t) => {
  const dualOriginEnv = validDevEnv({
    CORS_ALLOWED_ORIGINS: ' http://localhost:5173 , http://127.0.0.1:5173 , http://localhost:5173 ',
  });
  const parsed = parseEnv(dualOriginEnv);
  assert.deepEqual(parsed.CORS_ALLOWED_ORIGINS, ['http://localhost:5173', 'http://127.0.0.1:5173']);

  assert.throws(
    () => parseEnv(validDevEnv({
      APP_ENV: 'production',
      NODE_ENV: 'production',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
      MYSQL_USER: 'learnloop_prod_app',
      MYSQL_PASSWORD: 'RealStrongSyntheticPassword#99',
      JWT_SIGNING_SECRET: 'IiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiI',
      MAIL_TRANSPORT_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com',
      AI_PROVIDER_MODE: 'disabled',
    })),
    /https:\/\//i,
  );

  const runtime = await startHttpServer({ rawEnv: dualOriginEnv, listenPort: 0 });
  t.after(() => runtime.shutdown());
  const port = runtime.server.address().port;

  // Both exact local origins pass CSRF Origin guard (reaching downstream auth/validation -> 401/422, NOT CSRF_ORIGIN_MISMATCH)
  for (const allowedOrigin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: allowedOrigin, 'x-csrf-protection': '1' },
    });
    const body = await res.json();
    assert.notEqual(body?.error?.code, 'CSRF_ORIGIN_MISMATCH', `${allowedOrigin} should be accepted by CSRF allowlist`);
    assert.equal(res.status, 401);
  }

  // Disallowed, near-match, wrong-scheme, and wrong-port origins are strictly rejected with 403 CSRF_ORIGIN_MISMATCH
  for (const badOrigin of [
    'http://localhost:5174',
    'http://127.0.0.1:5174',
    'https://localhost:5173',
    'http://localhost:5173.evil.test',
    'http://evil-localhost:5173',
    'https://evil.example',
  ]) {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { origin: badOrigin, 'x-csrf-protection': '1' },
    });
    const body = await res.json();
    assert.equal(res.status, 403, `${badOrigin} must be rejected`);
    assert.equal(body?.error?.code, 'CSRF_ORIGIN_MISMATCH', `${badOrigin} must fail with CSRF_ORIGIN_MISMATCH`);
  }
});

test('IN-MEMORY MOCK HTTP] readiness endpoint fails closed while liveness stays healthy during shutdown state', async (t) => {
  const app = createFoundationApp({
    config: parseEnv(validDevEnv()),
    getReadiness: () => false,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  const readiness = await fetch(`${baseUrl}/readyz`);
  assert.equal(readiness.status, 503);
  assert.deepEqual((await readiness.json()).data, { status: 'shutting_down' });
  const liveness = await fetch(`${baseUrl}/healthz`);
  assert.equal(liveness.status, 200);
  assert.deepEqual((await liveness.json()).data, { status: 'ok' });
});

test('IN-MEMORY MOCK HTTP] graceful shutdown drains active HTTP requests before closing runtime resources', async (t) => {
  let releaseRequest;
  let markRequestStarted;
  const requestStarted = new Promise((resolve) => { markRequestStarted = resolve; });
  const requestGate = new Promise((resolve) => { releaseRequest = resolve; });
  const events = [];

  const runtime = await startHttpServer({
    rawEnv: validDevEnv(),
    listenPort: 0,
    closeResources: [
      async () => { events.push('pool-closed'); },
      async () => { events.push('limiters-closed'); },
    ],
    registerRoutes(app) {
      app.get('/api/v1/test/slow', async (req, res) => {
        markRequestStarted();
        await requestGate;
        events.push('request-finished');
        res.status(200).send('done');
      });
    },
  });
  t.after(() => runtime.shutdown());

  const port = runtime.server.address().port;
  const requestPromise = fetch(`http://127.0.0.1:${port}/api/v1/test/slow`);
  await requestStarted;

  const firstShutdown = runtime.shutdown();
  const secondShutdown = runtime.shutdown();
  assert.equal(firstShutdown, secondShutdown, 'shutdown must be idempotent');
  assert.equal(runtime.isReady(), false, 'runtime becomes unready before draining requests');
  assert.equal(runtime.server.listening, false, 'shutdown stops accepting new connections');
  assert.deepEqual(events, [], 'resources remain open while an active request drains');
  await assert.rejects(
    fetch(`http://127.0.0.1:${port}/api/v1/healthz`),
    (error) => error.cause?.code === 'ECONNREFUSED',
    'new requests are refused after shutdown begins',
  );

  releaseRequest();
  const response = await requestPromise;
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'done');
  await firstShutdown;
  assert.deepEqual(events, ['request-finished', 'pool-closed', 'limiters-closed']);
});

test('IN-MEMORY MOCK HTTP] shutdown enforces the single total deadline and force-closes resources', async (t) => {
  let markRequestStarted;
  const requestStarted = new Promise((resolve) => { markRequestStarted = resolve; });
  const forceClosed = [];
  const runtime = await startHttpServer({
    rawEnv: validDevEnv(),
    listenPort: 0,
    shutdownDeadlineMs: 35,
    closeResources: () => new Promise(() => {}),
    forceCloseResources: async () => { forceClosed.push('resources'); },
    registerRoutes(app) {
      app.get('/api/v1/test/stuck', (req, res) => {
        markRequestStarted();
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('started');
      });
    },
  });
  t.after(() => runtime.shutdown().catch(() => {}));

  const port = runtime.server.address().port;
  const requestPromise = fetch(`http://127.0.0.1:${port}/api/v1/test/stuck`)
    .then(async (response) => { await response.text(); return null; })
    .catch((error) => error);
  await requestStarted;
  const shutdownStartedAt = Date.now();
  await assert.rejects(
    runtime.shutdown(),
    (error) => error.code === 'SERVER_SHUTDOWN_DEADLINE_EXCEEDED',
  );
  const elapsedMs = Date.now() - shutdownStartedAt;

  assert.equal(runtime.isReady(), false);
  assert.ok(elapsedMs < 250, `shutdown should stop waiting near its 35ms deadline (actual ${elapsedMs}ms)`);
  assert.deepEqual(forceClosed, ['resources']);
  const fetchError = await requestPromise;
  assert.ok(fetchError instanceof Error, 'deadline force-close terminates the active request');
});

test('IN-MEMORY MOCK HTTP] deadline is shared by drain and cleanup phases', async (t) => {
  let releaseRequest;
  let markRequestStarted;
  let markCleanupStarted;
  const requestStarted = new Promise((resolve) => { markRequestStarted = resolve; });
  const cleanupStarted = new Promise((resolve) => { markCleanupStarted = resolve; });
  const requestGate = new Promise((resolve) => { releaseRequest = resolve; });
  const runtime = await startHttpServer({
    rawEnv: validDevEnv(),
    listenPort: 0,
    shutdownDeadlineMs: 80,
    closeResources: async () => {
      markCleanupStarted();
      return new Promise(() => {});
    },
    forceCloseResources: async () => {},
    registerRoutes(app) {
      app.get('/api/v1/test/drain-before-cleanup', async (req, res) => {
        markRequestStarted();
        await requestGate;
        res.status(200).send('drained');
      });
    },
  });
  t.after(() => runtime.shutdown().catch(() => {}));

  const port = runtime.server.address().port;
  const requestPromise = fetch(`http://127.0.0.1:${port}/api/v1/test/drain-before-cleanup`);
  await requestStarted;
  const shutdownStartedAt = Date.now();
  const shutdownPromise = runtime.shutdown();
  setTimeout(releaseRequest, 35);
  await cleanupStarted;
  await assert.rejects(
    shutdownPromise,
    (error) => error.code === 'SERVER_SHUTDOWN_DEADLINE_EXCEEDED',
  );
  assert.ok(Date.now() - shutdownStartedAt < 180, 'cleanup receives only the time remaining on the original deadline');
  assert.equal((await requestPromise).status, 200);
});

test('PURE UNIT] cleanup rejection runs remaining hooks, force-closes and fails shutdown', async () => {
  const hooksRun = [];
  const runtime = createServerRuntime({
    rawEnv: validDevEnv(),
    closeResources: [
      async () => { hooksRun.push('first'); throw new Error('private pool failure'); },
      async () => { hooksRun.push('second'); },
    ],
    forceCloseResources: async () => { hooksRun.push('force'); },
  });

  await assert.rejects(runtime.shutdown(), (error) => error.code === 'SERVER_RESOURCE_CLEANUP_FAILED');
  assert.deepEqual(hooksRun, ['first', 'second', 'force']);
});

test('PURE UNIT] graceful shutdown signal handler is idempotent and sets failure exit status safely', async () => {
  const listeners = new Map();
  const processLike = {
    exitCode: 0,
    once(signal, handler) { listeners.set(signal, handler); },
  };
  const messages = [];
  let shutdownCalls = 0;
  const runtime = {
    logger: {
      info(message) { messages.push(message); },
      error(message) { messages.push(message); },
    },
    async shutdown() { shutdownCalls += 1; throw new Error('private runtime detail'); },
  };

  bindGracefulShutdownSignals(runtime, processLike);
  listeners.get('SIGTERM')();
  listeners.get('SIGINT')();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(shutdownCalls, 1);
  assert.equal(processLike.exitCode, 1);
  assert.deepEqual(messages, [
    'LearnLoop server graceful shutdown requested',
    'LearnLoop server graceful shutdown failed',
  ]);
});

test('PURE UNIT] logger redactValue strips secrets, bearer headers, private journals, senderUserId, and circular refs', () => {
  const circular = { token: 'secret-tok', nested: { journalBody: 'private note', safeCount: 3 } };
  circular.self = circular;
  const redacted = redactValue({
    authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
    cookie: 'refresh_token=abc',
    passwordHash: '$argon2id$xyz',
    sender_user_id: 99,
    circular,
  });

  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.cookie, '[REDACTED]');
  assert.equal(redacted.passwordHash, '[REDACTED]');
  assert.equal(redacted.sender_user_id, '[REDACTED]');
  assert.equal(redacted.circular.token, '[REDACTED]');
  assert.equal(redacted.circular.nested.journalBody, '[REDACTED]');
  assert.equal(redacted.circular.nested.safeCount, 3);
  assert.equal(redacted.circular.self, '[CIRCULAR]');

  const lines = [];
  const logger = createLogger({ level: 'warn', sink: (line) => lines.push(JSON.parse(line)) });
  logger.info('ignored debug/info message');
  logger.warn('visible warning', { authorization: 'Bearer secret123', orgId: 7 });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].context.authorization, '[REDACTED]');
  assert.equal(lines[0].context.orgId, 7);

  // Synchronized redaction for learningJournal, toEmail, senderEmail, inline Bearer/JWT/email inside Error message & nested cause
  const errorWithCause = new Error('Upstream failed with Bearer abcdef123456 and user@example.com', {
    cause: new Error('Inner failure header eyJhbGciOiJIUzI1NiJ9.payload123.sig456789'),
  });
  const errLogs = [];
  const errLogger = createLogger({ level: 'error', sink: (line) => errLogs.push(JSON.parse(line)) });
  errLogger.error('Request error for alice@example.com', {
    learningJournal: 'private thoughts',
    toEmail: 'recipient@example.com',
    senderEmail: 'sender@example.com',
    error: errorWithCause,
  });
  assert.equal(errLogs.length, 1);
  assert.equal(errLogs[0].message.includes('alice@example.com'), false);
  assert.equal(errLogs[0].context.learningJournal, '[REDACTED]');
  assert.equal(errLogs[0].context.toEmail, '[REDACTED]');
  assert.equal(errLogs[0].context.senderEmail, '[REDACTED]');
  assert.equal(errLogs[0].context.error.message.includes('abcdef123456'), false);
  assert.equal(errLogs[0].context.error.message.includes('user@example.com'), false);
  assert.equal(errLogs[0].context.error.cause.message.includes('sig456789'), false);

  const tokenUrlErr = new Error('SMTP gateway error forwarding https://app.learnloop.test/verify?token=raw-one-time-tok-999&next=home');
  const urlLogs = [];
  const urlLogger = createLogger({ level: 'error', sink: (line) => urlLogs.push(JSON.parse(line)) });
  urlLogger.error('Mail failure', { error: tokenUrlErr });
  assert.equal(urlLogs[0].context.error.message.includes('raw-one-time-tok-999'), false);
  assert.match(urlLogs[0].context.error.message, /\?token=\[REDACTED\]&next=home/);
});

test('IN-MEMORY MOCK HTTP] Express foundation /healthz returns JSON envelope without DB and 404 returns JSON error envelope', async (t) => {
  const cfg = parseEnv(validDevEnv());
  const lines = [];
  const logger = createLogger({ level: 'error', sink: (l) => lines.push(l) });
  const app = createFoundationApp({ config: cfg, logger });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const healthRes = await fetch(`${baseUrl}/api/v1/healthz`);
  assert.equal(healthRes.status, 200);
  assert.match(healthRes.headers.get('content-type') || '', /application\/json/);
  assert.ok(healthRes.headers.get('x-request-id'));
  const healthBody = await healthRes.json();
  assert.deepEqual(healthBody.data, { status: 'ok' });
  assert.ok(healthBody.meta.timestampUtc.endsWith('Z'));

  const notFoundRes = await fetch(`${baseUrl}/api/v1/does-not-exist`);
  assert.equal(notFoundRes.status, 404);
  assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/);
  const notFoundBody = await notFoundRes.json();
  assert.equal(notFoundBody.error.code, 'ROUTE_NOT_FOUND');
  assert.equal(lines.length, 0);
});

test('IN-MEMORY MOCK HTTP] requestIdMiddleware generates CHAR(36) UUID with TRUST_PROXY=false regardless of inbound X-Request-Id', async (t) => {
  const seenCorrelationIds = [];
  const cfg = parseEnv(validDevEnv({ TRUST_PROXY: 'false' }));
  const logger = createLogger({ level: 'error', sink: () => {} });
  const app = createFoundationApp({
    config: cfg,
    logger,
    registerRoutes(targetApp) {
      targetApp.get('/api/v1/test/req-id', (req, res) => {
        seenCorrelationIds.push({ requestId: req.requestId, clientCorrelationId: req.clientCorrelationId ?? null });
        res.status(200).json({ data: { requestId: req.requestId } });
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // 1. Missing X-Request-Id -> 36-char server UUID
  const resMissing = await fetch(`http://127.0.0.1:${port}/api/v1/test/req-id`);
  assert.equal(resMissing.status, 200);
  const idMissing = resMissing.headers.get('x-request-id');
  assert.equal(idMissing.length, 36);
  assert.match(idMissing, uuidRegex);

  // 2. Oversized 37..64 char X-Request-Id -> server generates fresh 36-char UUID, keeps correlation separate
  const longHeader = 'client-trace-'.padEnd(50, 'x');
  const resLong = await fetch(`http://127.0.0.1:${port}/api/v1/test/req-id`, {
    headers: { 'x-request-id': longHeader },
  });
  const idLong = resLong.headers.get('x-request-id');
  assert.equal(idLong.length, 36);
  assert.match(idLong, uuidRegex);
  assert.notEqual(idLong, longHeader);

  // 3. Invalid chars or spoofed 36-char X-Request-Id -> server never reuses client ID when TRUST_PROXY=false
  const clientUuid = '11111111-1111-4111-8111-111111111111';
  const resSpoof = await fetch(`http://127.0.0.1:${port}/api/v1/test/req-id`, {
    headers: { 'x-request-id': clientUuid },
  });
  const idSpoof = resSpoof.headers.get('x-request-id');
  assert.equal(idSpoof.length, 36);
  assert.notEqual(idSpoof, clientUuid);

  const resInvalid = await fetch(`http://127.0.0.1:${port}/api/v1/test/req-id`, {
    headers: { 'x-request-id': 'bad space/chars!' },
  });
  assert.equal(resInvalid.headers.get('x-request-id').length, 36);

  // 4. Duplicate X-Request-Id headers over raw HTTP -> collapsed comma header fails safe regex, server generates fresh UUID
  const dupHeaders = await new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/v1/test/req-id',
        headers: { 'x-request-id': ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'] },
      },
      (res) => resolve(res.headers['x-request-id']),
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(dupHeaders.length, 36);
  assert.match(dupHeaders, uuidRegex);

  assert.equal(seenCorrelationIds[1].clientCorrelationId, longHeader);
  assert.equal(seenCorrelationIds[3].clientCorrelationId, null);
  assert.equal(seenCorrelationIds[4].clientCorrelationId, null);
});
