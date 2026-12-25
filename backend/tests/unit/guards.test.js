import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { validateAdminBootstrapPreflight } from '../../src/cli/bootstrap-admin-guard.js';
import { createFoundationApp } from '../../src/http/app.js';
import {
  createCookieCsrfGuard,
  createCookieCsrfRouteGuard,
  createLoginJsonCsrfGuard,
} from '../../src/http/middleware/cookie-csrf.js';
import { validateOrigin } from '../../src/http/security/origin-validator.js';
import { createDisabledMailer, createInMemoryTestMailer } from '../../src/infra/mailer.port.js';
import { createLogger } from '../../src/infra/logger.js';
import {
  loginBodySchema,
  parseStrictDto,
  passwordChangeBodySchema,
  passwordResetConfirmBodySchema,
  registerBodySchema,
} from '../../src/modules/identity/auth.schemas.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import * as permissionPolicy from '../../src/modules/trust-governance/permission-policy.js';
import { assertOrgAdminAssignableRoles, evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';

test('[PURE UNIT] Origin validator and non-Prod bootstrap guard enforce exact boundaries', () => {
  const allowed = ['http://localhost:5173'];
  assert.equal(validateOrigin({ originHeader: 'http://localhost:5173', allowedOrigins: allowed }), 'http://localhost:5173');

  assert.throws(() => validateOrigin({ originHeader: 'null', allowedOrigins: allowed }), (e) => e.code === 'CSRF_ORIGIN_NULL');
  assert.throws(() => validateOrigin({ originHeader: undefined, allowedOrigins: allowed }), (e) => e.code === 'CSRF_ORIGIN_MISSING');
  assert.throws(() => validateOrigin({ originHeader: 'http://localhost:5173.evil.com', allowedOrigins: allowed }), (e) => e.code === 'CSRF_ORIGIN_MISMATCH');

  // Reject userinfo, path, query, fragment, trailing slash, and non-canonical Origin syntax
  for (const badOrigin of [
    'http://evil@localhost:5173',
    'http://user:pass@localhost:5173',
    'http://localhost:5173/login',
    'http://localhost:5173/',
    'http://localhost:5173?foo=bar',
    'http://localhost:5173#frag',
  ]) {
    assert.throws(
      () => validateOrigin({ originHeader: badOrigin, allowedOrigins: allowed }),
      (e) => e.code === 'CSRF_ORIGIN_MISMATCH',
      `Expected CSRF_ORIGIN_MISMATCH for ${badOrigin}`,
    );
  }
  assert.throws(
    () => validateOrigin({ originHeader: undefined, refererHeader: 'http://evil@localhost:5173/app', allowedOrigins: allowed, allowRefererFallback: true }),
    (e) => e.code === 'CSRF_ORIGIN_MISMATCH',
  );

  // (Final check): Explicit strict Origin vs Referer fallback tests (path/query allowed on Referer, userinfo/scheme/forged blocked)
  const exampleAllowed = ['https://app.example.com'];
  assert.equal(
    validateOrigin({ originHeader: 'https://app.example.com', allowedOrigins: exampleAllowed }),
    'https://app.example.com',
  );
  assert.throws(
    () => validateOrigin({ originHeader: 'https://app.example.com/', allowedOrigins: exampleAllowed }),
    (e) => e.code === 'CSRF_ORIGIN_MISMATCH',
  );
  assert.equal(
    validateOrigin({
      originHeader: undefined,
      refererHeader: 'https://app.example.com/login',
      allowedOrigins: exampleAllowed,
      allowRefererFallback: true,
    }),
    'https://app.example.com',
  );
  assert.equal(
    validateOrigin({
      originHeader: undefined,
      refererHeader: 'https://app.example.com/login?source=web',
      allowedOrigins: exampleAllowed,
      allowRefererFallback: true,
    }),
    'https://app.example.com',
  );
  for (const badReferer of [
    'https://user:pass@app.example.com/login',
    'https://@app.example.com/login',
    'https://app.example.com.evil.com/login',
    'https://evil.example/login',
    'javascript:alert(1)',
    'ftp://app.example.com/login',
    'file:///etc/passwd',
  ]) {
    assert.throws(
      () =>
        validateOrigin({
          originHeader: undefined,
          refererHeader: badReferer,
          allowedOrigins: exampleAllowed,
          allowRefererFallback: true,
        }),
      (e) => e.code === 'CSRF_ORIGIN_MISMATCH',
      `Expected CSRF_ORIGIN_MISMATCH for Referer ${badReferer}`,
    );
  }
  // Invalid Origin must never silently fall back to valid Referer
  assert.throws(
    () =>
      validateOrigin({
        originHeader: 'https://evil.example',
        refererHeader: 'https://app.example.com/login',
        allowedOrigins: exampleAllowed,
        allowRefererFallback: true,
      }),
    (e) => e.code === 'CSRF_ORIGIN_MISMATCH',
  );

  assert.throws(
    () =>
      validateAdminBootstrapPreflight({
        appEnv: 'production',
        nodeEnv: 'production',
        rawInput: {
          email: 'admin@learnloop.local',
          displayName: 'Admin One',
          password: 'VeryLongUniqueSecret#2026',
          reason: 'Initial isolated platform admin bootstrap for validation.',
          confirmationToken: 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP',
        },
      }),
    (e) => e.code === 'BOOTSTRAP_PROD_BLOCKED',
  );

  // (2026-12-15): enforces V1 15..128 Unicode code-point NFC policy + blocklist
  assert.throws(
    () =>
      validateAdminBootstrapPreflight({
        appEnv: 'development',
        nodeEnv: 'development',
        rawInput: {
          email: 'admin@learnloop.local',
          displayName: 'Admin One',
          password: '14CharsOnly!23',
          reason: 'Initial isolated platform admin bootstrap for validation.',
          confirmationToken: 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP',
        },
      }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );

  assert.throws(
    () =>
      validateAdminBootstrapPreflight({
        appEnv: 'development',
        nodeEnv: 'development',
        rawInput: {
          email: 'admin@learnloop.local',
          displayName: 'Admin One',
          password: 'password1234567',
          reason: 'Initial isolated platform admin bootstrap for validation.',
          confirmationToken: 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP',
        },
      }),
    (e) => e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );

  const okCli = validateAdminBootstrapPreflight({
    appEnv: 'development',
    nodeEnv: 'development',
    rawInput: {
      email: '  Admin@LearnLoop.Local ',
      displayName: 'Platform Owner',
      password: 'UniqueNonDefaultSecret!2026',
      reason: 'Initial isolated bootstrap under non-prod guard.',
      confirmationToken: 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP',
    },
  });
  assert.equal(okCli.emailNormalized, 'admin@learnloop.local');
  assert.equal(okCli.passwordPolicyStatus, 'ENFORCED_V1_15_TO_128_NFC');
  assert.equal(okCli.hashingDependencyStatus, 'ARGON2ID_0_45_3_ABI_VERIFIED');
  assert.equal(okCli.dbExecutionStatus, 'BLOCKED_DB_PROVISIONING');
});

test('[PURE UNIT] register, reset, and change schemas enforce 15..128 NFC policy while loginBodySchema remains 1..128', async () => {
  // Creation, reset confirm, and reusable internal change helper enforce 15..128 NFC -> WEAK_OR_BLOCKED_PASSWORD vs structural VALIDATION_ERROR
  assert.throws(
    () => parseStrictDto(registerBodySchema, {
      email: 'learner@example.com',
      password: '               ',
      displayName: 'Whitespace',
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );
  assert.throws(
    () => parseStrictDto(registerBodySchema, {
      email: 'learner@example.com',
      password: 'ShortPass12345',
      displayName: 'TooShort14',
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );
  assert.throws(
    () => parseStrictDto(passwordResetConfirmBodySchema, {
      token: 'a'.repeat(32),
      newPassword: 'ShortPass12345',
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );
  assert.throws(
    () => parseStrictDto(passwordChangeBodySchema, {
      currentPassword: 'old',
      newPassword: 'password1234567',
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );

  const cleanReg = parseStrictDto(registerBodySchema, {
    email: '  Learner.User@Example.COM ',
    password: 'StrongPassword123',
    displayName: 'Nguyen Van A',
  });
  assert.equal(cleanReg.email, 'learner.user@example.com');
  assert.equal(cleanReg.displayName, 'Nguyen Van A');

  // Mass-assignment & structural missing/wrong-type attempts must yield VALIDATION_ERROR
  assert.throws(
    () =>
      parseStrictDto(registerBodySchema, {
        email: 'attacker@example.com',
        password: 'StrongPassword123',
        displayName: 'Attacker',
        role: 'platform_admin',
      }),
    (e) => e.statusCode === 422 && e.code === 'VALIDATION_ERROR',
  );
  assert.throws(
    () =>
      parseStrictDto(registerBodySchema, {
        email: 'learner@example.com',
        displayName: 'MissingPassword',
      }),
    (e) => e.statusCode === 422 && e.code === 'VALIDATION_ERROR',
  );

  // Login schema preserves non-empty 1..128 check without imposing creation min-15 or blocklist
  const cleanLogin = parseStrictDto(loginBodySchema, {
    email: 'USER@DOMAIN.VN',
    password: 'x',
  });
  assert.equal(cleanLogin.email, 'user@domain.vn');

  const disabledMailer = createDisabledMailer();
  await assert.rejects(() => disabledMailer.sendVerificationEmail(), (e) => e.statusCode === 503);

  const logLines = [];
  const logger = createLogger({ level: 'info', sink: (l) => logLines.push(l) });
  const testMailer = createInMemoryTestMailer({ logger });
  const dispatchResult = await testMailer.sendVerificationEmail({
    toEmail: 'learner@example.com',
    publicActionRef: 'req-001',
  });
  assert.equal(dispatchResult.accepted, true);
  assert.equal(testMailer.getOutbox()[0].tokenLogged, '[REDACTED]');
  assert.equal(logLines.some((line) => line.includes('learner@example.com')), false);
});

test('[IN-MEMORY MOCK HTTP] Cookie CSRF guard isolates cookie routes from Bearer APIs and enforces Login JSON CSRF', async (t) => {
  const allowedOrigins = ['http://localhost:5173'];
  const app = createFoundationApp({
    config: { TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 65536 },
    registerRoutes(targetApp) {
      targetApp.use(createCookieCsrfGuard({ allowedOrigins }));

      targetApp.post('/api/v1/auth/refresh', (req, res) => {
        res.status(200).json({ data: { csrfGuardPassed: true } });
      });
      targetApp.post('/api/v1/auth/logout', (req, res) => {
        res.status(200).json({ data: { loggedOut: true } });
      });
      targetApp.post('/api/v1/auth/logout-all', (req, res) => {
        res.status(200).json({ data: { loggedOutAll: true } });
      });
      targetApp.post('/api/v1/auth/login', createLoginJsonCsrfGuard({ allowedOrigins }), (req, res) => {
        res.status(200).json({ data: { loginGuardPassed: true } });
      });
      targetApp.get('/api/v1/watchlists', (req, res) => {
        res.status(200).json({ data: { safeReadAllowed: true } });
      });
      targetApp.post('/api/v1/watchlists', (req, res) => {
        res.status(201).json({ data: { bearerRoute: true } });
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. CSRF-01: Missing X-CSRF-Protection on /auth/refresh -> 403 CSRF_HEADER_MISSING
  const missingHeaderRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(missingHeaderRes.status, 403);
  assert.equal((await missingHeaderRes.json()).error.code, 'CSRF_HEADER_MISSING');

  // 2. CSRF-01: Express 5 path variants (trailing slash, uppercase, query, logout-all) must NOT bypass CSRF
  for (const variantPath of [
    '/api/v1/auth/refresh/',
    '/API/V1/AUTH/REFRESH',
    '/API/v1/auth/refresh/?next=home',
    '/api/v1/auth/logout/',
    '/API/V1/AUTH/LOGOUT',
    '/api/v1/auth/logout-all/',
    '/API/V1/AUTH/LOGOUT-ALL?scope=all',
  ]) {
    const missingOriginVariantRes = await fetch(`${baseUrl}${variantPath}`, { method: 'POST' });
    assert.equal(missingOriginVariantRes.status, 403, `Expected 403 on ${variantPath} without Origin`);
    assert.equal((await missingOriginVariantRes.json()).error.code, 'CSRF_ORIGIN_MISSING');

    const missingHeaderVariantRes = await fetch(`${baseUrl}${variantPath}`, {
      method: 'POST',
      headers: { origin: 'http://localhost:5173' },
    });
    assert.equal(missingHeaderVariantRes.status, 403, `Expected 403 on ${variantPath} without CSRF header`);
    assert.equal((await missingHeaderVariantRes.json()).error.code, 'CSRF_HEADER_MISSING');

    const validVariantRes = await fetch(`${baseUrl}${variantPath}`, {
      method: 'POST',
      headers: { origin: 'http://localhost:5173', 'x-csrf-protection': '1' },
    });
    assert.equal(validVariantRes.status, 200, `Expected 200 on valid ${variantPath}`);
  }

  // 3. CSRF-01: Wrong Origin on /auth/logout -> 403 CSRF_ORIGIN_MISMATCH
  const badOriginRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'x-csrf-protection': '1', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(badOriginRes.status, 403);
  assert.equal((await badOriginRes.json()).error.code, 'CSRF_ORIGIN_MISMATCH');

  // 4. CSRF-01: Valid Origin + X-CSRF-Protection: 1 on /refresh, /logout, /logout-all -> 200
  for (const okPath of ['/api/v1/auth/refresh', '/api/v1/auth/logout', '/api/v1/auth/logout-all']) {
    const okRes = await fetch(`${baseUrl}${okPath}`, {
      method: 'POST',
      headers: { origin: 'http://localhost:5173', 'x-csrf-protection': '1', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(okRes.status, 200);
  }

  // 5. Safe methods (GET/OPTIONS/HEAD) are NOT wrongly rejected as CSRF missing-origin/header
  const safeGetWatchlistRes = await fetch(`${baseUrl}/api/v1/watchlists`);
  assert.equal(safeGetWatchlistRes.status, 200);
  const safeGetRefreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`);
  assert.equal(safeGetRefreshRes.status, 404);
  const safeOptionsRefreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, { method: 'OPTIONS' });
  assert.notEqual(safeOptionsRefreshRes.status, 403);

  // 6. AUTH-BEARER-01: Bearer domain API without Origin & without X-CSRF-Protection passes CSRF middleware -> 201
  const bearerRes = await fetch(`${baseUrl}/api/v1/watchlists`, {
    method: 'POST',
    headers: { authorization: 'Bearer synthetic.jwt.placeholder', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Backend Track' }),
  });
  assert.equal(bearerRes.status, 201);

  // 7. Login CSRF: form-urlencoded rejected as 400 INVALID_CONTENT_TYPE
  const formLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'email=a@b.com&password=secret',
  });
  assert.equal(formLoginRes.status, 400);
  assert.equal((await formLoginRes.json()).error.code, 'INVALID_CONTENT_TYPE');
});

test('[IN-MEMORY MOCK HTTP] app.js & direct auth lifecycle router guard enforce CSRF even without app-level path middleware', async (t) => {
  const allowedOrigins = ['http://localhost:5173'];
  const app = createFoundationApp({
    config: { TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 65536, CORS_ALLOWED_ORIGINS: allowedOrigins },
    registerRoutes(targetApp) {
      const authRouter = express.Router();
      const routeCsrfGuard = createCookieCsrfRouteGuard({ allowedOrigins });
      authRouter.post('/refresh', routeCsrfGuard, (req, res) => {
        res.status(200).json({ data: { refreshed: true } });
      });
      authRouter.post('/logout-all', routeCsrfGuard, (req, res) => {
        res.status(200).json({ data: { revokedAll: true } });
      });
      targetApp.use('/api/v1/auth', authRouter);
      targetApp.post('/api/v1/watchlists', (req, res) => {
        res.status(201).json({ data: { created: true } });
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Test variants using raw http.request as well so dot-segments & encoded paths reach Express directly
  for (const variantPath of ['/api/v1/auth/refresh/', '/API/V1/AUTH/REFRESH?x=1', '/api/v1/auth/logout-all/']) {
    const blockedRes = await fetch(`${baseUrl}${variantPath}`, { method: 'POST' });
    assert.equal(blockedRes.status, 403);
    assert.equal((await blockedRes.json()).error.code, 'CSRF_ORIGIN_MISSING');
  }

  // Test raw HTTP variants (no client URL normalization) to confirm NONE can hit the handler without CSRF
  for (const rawPath of ['/api/v1/auth/refresh/', '/API/V1/AUTH/REFRESH/', '/api/v1/auth/./refresh', '/api/v1/auth/%72efresh']) {
    const rawResult = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port: server.address().port, path: rawPath, method: 'POST' },
        (res) => resolve(res.statusCode),
      );
      req.on('error', reject);
      req.end();
    });
    assert.notEqual(rawResult, 200, `Raw path ${rawPath} must never succeed without CSRF`);
    assert.ok(rawResult === 403 || rawResult === 404);
  }

  // Mixed Bearer + Cookie-endpoint call still enforces CSRF on cookie lifecycle endpoints
  const bearerOnRefreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { authorization: 'Bearer synthetic.jwt.placeholder' },
  });
  assert.equal(bearerOnRefreshRes.status, 403);

  const okRouterRes = await fetch(`${baseUrl}/api/v1/auth/refresh/`, {
    method: 'POST',
    headers: { origin: 'http://localhost:5173', 'x-csrf-protection': '1' },
  });
  assert.equal(okRouterRes.status, 200);

  // Bearer domain route unaffected
  const bearerOkRes = await fetch(`${baseUrl}/api/v1/watchlists`, {
    method: 'POST',
    headers: { authorization: 'Bearer synthetic.jwt.placeholder', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(bearerOkRes.status, 201);
});

test('[PURE UNIT & IN-MEMORY MOCK TX] policy evaluator, fail-closed AuditWriter, and coordinator boundaries', async () => {
  const activeUser = { id: 11, status: 'active', tokenVersion: 2, platformRoles: ['learner'] };
  const approvedOrg = { id: 5, status: 'approved' };
  const activeMembership = { id: 88, userId: 11, organizationId: 5, status: 'active', permissionVersion: 4, roles: ['instructor'] };

  assert.deepEqual(
    evaluateAuthorization({
      user: activeUser,
      expectedTokenVersion: 2,
      orgScope: { requestedOrgId: 5, organization: approvedOrg, membership: activeMembership, expectedPermissionVersion: 4 },
      isMutation: true,
      requiredOrgRoles: ['instructor', 'org_admin'],
    }),
    { allowed: true },
  );

  // Stale permission_version -> 403 ROLE_CONTEXT_STALE
  assert.throws(
    () =>
      evaluateAuthorization({
        user: activeUser,
        orgScope: { requestedOrgId: 5, organization: approvedOrg, membership: activeMembership, expectedPermissionVersion: 3 },
      }),
    (e) => e.code === 'ROLE_CONTEXT_STALE',
  );

  // blocks normal-member reads and writes in suspended organizations.
  assert.throws(
    () =>
      evaluateAuthorization({
        user: activeUser,
        orgScope: { requestedOrgId: 5, organization: { id: 5, status: 'suspended' }, membership: activeMembership },
        isMutation: true,
      }),
    (e) => e.code === 'ORG_SUSPENDED',
  );
  assert.throws(
    () =>
      evaluateAuthorization({
        user: activeUser,
        orgScope: { requestedOrgId: 5, organization: { id: 5, status: 'suspended' }, membership: activeMembership },
        isMutation: false,
      }),
    (e) => e.statusCode === 403 && e.code === 'ORG_SUSPENDED',
  );
  assert.throws(
    () => evaluateAuthorization({
      user: activeUser,
      orgScope: { requestedOrgId: 5, organization: { id: 5, status: 'suspended' }, membership: activeMembership },
      isMutation: false,
      suspendedOrgReadPolicy: 'HISTORICAL_READ_ONLY_OPT_B',
    }),
    (e) => e.statusCode === 403 && e.code === 'ORG_SUSPENDED',
  );
  for (const unknownStatus of [undefined, null, 'pending', 'future_status']) {
    assert.throws(
      () => evaluateAuthorization({
        user: activeUser,
        orgScope: {
          requestedOrgId: 5,
          organization: { id: 5, status: unknownStatus },
          membership: activeMembership,
        },
        isMutation: true,
      }),
      (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
    );
  }

  // Self-verify forbidden & Org Admin allowlist blocks org_admin escalation
  assert.throws(
    () => evaluateAuthorization({ user: activeUser, ownerUserId: 11, disallowSelfAction: true }),
    (e) => e.code === 'SELF_VERIFY_FORBIDDEN',
  );
  assert.throws(() => assertOrgAdminAssignableRoles(['learner', 'org_admin']), (e) => e.statusCode === 403);
  assert.deepEqual(assertOrgAdminAssignableRoles(['learner', 'employer']), ['learner', 'employer']);
  assert.equal('ORG_ASSIGNABLE_ROLES_BY_ORG_ADMIN' in permissionPolicy, false);
  assert.equal('ALL_ORG_ROLES' in permissionPolicy, false);
  assert.equal('PLATFORM_ROLES' in permissionPolicy, false);

  // Fail-closed AuditWriter rejects private journal keys and propagates DB failures to rollback TX
  const auditWriter = createAuditWriter();
  const txLog = [];
  const auditParams = [];
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: {
      async withTransaction(cb) {
        txLog.push('begin');
        try {
          const out = await cb({
            async execute(sql, params) {
              txLog.push(sql);
              if (sql.startsWith('INSERT INTO audit_logs')) auditParams.push(params);
              if (params.includes('FAIL_AUDIT')) {
                throw new Error('Audit write denied');
              }
              return [{ affectedRows: 1 }];
            },
          });
          txLog.push('commit');
          return out;
        } catch (err) {
          txLog.push('rollback');
          throw err;
        }
      },
    },
    auditWriter,
    policyEvaluator: evaluateAuthorization,
  });

  await assert.rejects(
    () =>
      coordinator.runAuthorizedTransaction({
        loadContext: async () => ({
          user: activeUser,
          orgScope: { requestedOrgId: 5, organization: approvedOrg, membership: activeMembership, expectedPermissionVersion: 4 },
        }),
        authzCriteria: { isMutation: true, requiredOrgRoles: ['instructor'] },
        action: async () => ({ ok: true }),
        auditEvent: {
          actorUserId: 11,
          organizationId: 5,
          actionCode: 'FAIL_AUDIT',
          targetType: 'skill_evidence',
          targetRef: 'ev-9',
        },
      }),
    /Audit write denied/,
  );
  assert.equal(txLog[txLog.length - 1], 'rollback');

  let forgedExecutorUsed = false;
  await coordinator.runAuthorizedTransaction({
    loadContext: async () => ({
      user: activeUser,
      orgScope: { requestedOrgId: 5, organization: approvedOrg, membership: activeMembership, expectedPermissionVersion: 4 },
    }),
    authzCriteria: { isMutation: true, requiredOrgRoles: ['instructor'] },
    action: async () => ({
      auditOverrides: { actorUserId: 999, organizationId: 999 },
    }),
    auditEvent: {
      tx: {
        async execute() {
          forgedExecutorUsed = true;
        },
      },
      actorUserId: 998,
      organizationId: 998,
      actionCode: 'SAFE_AUDIT',
      targetType: 'skill_evidence',
      targetRef: 'ev-10',
    },
  });
  assert.equal(forgedExecutorUsed, false);
  assert.deepEqual(auditParams.at(-1).slice(1, 3), [activeUser.id, approvedOrg.id]);
  assert.equal(txLog.at(-1), 'commit');

  // Anti-disclosure 404 masking — non-member probing draft, suspended, or missing Org gets identical 404
  for (const orgCandidate of [
    null,
    { id: 99, status: 'draft' },
    { id: 99, status: 'suspended' },
    { id: 99, status: 'approved' },
  ]) {
    assert.throws(
      () =>
        evaluateAuthorization({
          user: activeUser,
          orgScope: { requestedOrgId: 99, organization: orgCandidate, membership: null },
        }),
      (e) => e.statusCode === 404 && e.code === 'RESOURCE_NOT_FOUND',
    );
  }
  assert.throws(
    () =>
      evaluateAuthorization({
        user: activeUser,
        orgScope: {
          requestedOrgId: 5,
          organization: approvedOrg,
          membership: { ...activeMembership, status: 'revoked' },
        },
      }),
    (e) => e.statusCode === 403 && e.code === 'MEMBERSHIP_REVOKED',
  );

  // AuditWriter enforces plain JSON object, redaction keys/values, enum outcome, and column bounds (no truncation)
  const dummyTx = { execute: async () => [{ affectedRows: 1 }] };
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        actionCode: 'ORG_ROLE_UPDATED',
        targetType: 'org_membership',
        targetRef: '88',
        metadata: ['root-array-invalid'],
      }),
    (e) => e.statusCode === 422,
  );
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        actionCode: 'ORG_ROLE_UPDATED',
        targetType: 'org_membership',
        targetRef: '88',
        metadata: { authorization: 'Bearer abcdef123456' },
      }),
    (e) => e.statusCode === 500,
  );
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        actionCode: 'ORG_ROLE_UPDATED',
        targetType: 'org_membership',
        targetRef: '88',
        metadata: { note: 'leaked email user@example.com' },
      }),
    (e) => e.statusCode === 500,
  );
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        requestId: 'x'.repeat(37),
        actionCode: 'ORG_ROLE_UPDATED',
        targetType: 'org_membership',
        targetRef: '88',
      }),
    (e) => e.statusCode === 500,
  );
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        actionCode: 'A'.repeat(81),
        targetType: 'org_membership',
        targetRef: '88',
      }),
    (e) => e.statusCode === 500,
  );
  await assert.rejects(
    () =>
      auditWriter.record({
        tx: dummyTx,
        actionCode: 'ORG_ROLE_UPDATED',
        targetType: 'org_membership',
        targetRef: '88',
        outcome: 'unknown_enum',
      }),
    (e) => e.statusCode === 500,
  );
});
