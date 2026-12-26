import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { validateAdminBootstrapPreflight } from '../../src/cli/bootstrap-admin-guard.js';
import { createFoundationApp } from '../../src/http/app.js';
import { hasLearnLoopAuthCookie } from '../../src/http/middleware/cookie-csrf.js';
import { createLogger } from '../../src/infra/logger.js';
import {
  createPasswordChangeBodySchema,
  createPasswordResetConfirmBodySchema,
  loginBodySchema,
  parseStrictDto,
  registerBodySchema,
} from '../../src/modules/identity/auth.schemas.js';
import {
  countUnicodeCodePoints,
  normalizePasswordPreserveWhitespace,
  PASSWORD_POLICY_RULES,
  validateLoginPasswordInput,
  validateNewPasswordPolicy,
} from '../../src/modules/identity/password-policy.js';
import {
  ARGON2ID_OPTIONS,
  hashNewPassword,
  isArgon2idPhcHash,
  needsPasswordRehash,
  verifyPasswordHash,
} from '../../src/modules/identity/password.service.js';

test('[PURE UNIT] Password Policy enforces 15..128 Unicode code points, NFC normalization, spaces preserved, control char rejection, and exact blocklists', () => {
  assert.equal(PASSWORD_POLICY_RULES.minCodePoints, 15);
  assert.equal(PASSWORD_POLICY_RULES.maxCodePoints, 128);
  assert.equal(PASSWORD_POLICY_RULES.normalizationForm, 'NFC');
  assert.equal(PASSWORD_POLICY_RULES.requireCharacterClasses, false);
  assert.equal(PASSWORD_POLICY_RULES.trimLeadingOrTrailingWhitespace, false);

  // 1. 14 code points rejected as WEAK_OR_BLOCKED_PASSWORD across policy, Register, Reset Confirm, Password Change helper,
  const len14 = 'FourteenChars!';
  assert.equal(countUnicodeCodePoints(len14), 14);
  assert.throws(
    () => validateNewPasswordPolicy(len14),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );
  assert.throws(
    () => parseStrictDto(registerBodySchema, {
      email: 'learner@example.com',
      password: len14,
      displayName: 'Learner',
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );
  assert.throws(
    () => parseStrictDto(createPasswordResetConfirmBodySchema({ email: 'learner@example.com' }), {
      token: 't'.repeat(32),
      newPassword: len14,
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );
  assert.throws(
    () => parseStrictDto(createPasswordChangeBodySchema({ email: 'learner@example.com' }), {
      currentPassword: 'old',
      newPassword: len14,
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );
  assert.throws(
    () => validateAdminBootstrapPreflight({
      appEnv: 'development',
      nodeEnv: 'development',
      rawInput: {
        email: 'admin@learnloop.local',
        displayName: 'Platform Owner',
        password: len14,
        reason: 'Initial isolated bootstrap validation with short password.',
        confirmationToken: 'CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP',
      },
    }),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD',
  );

  // 2. 15 code points accepted; 128 code points accepted; 129 rejected
  const len15 = 'FifteenChars!23';
  assert.equal(countUnicodeCodePoints(len15), 15);
  assert.equal(validateNewPasswordPolicy(len15), len15);

  const len128 = 'a'.repeat(128);
  assert.equal(countUnicodeCodePoints(len128), 128);
  assert.equal(validateNewPasswordPolicy(len128), len128);

  const len129 = 'a'.repeat(129);
  assert.equal(countUnicodeCodePoints(len129), 129);
  assert.throws(
    () => validateNewPasswordPolicy(len129),
    (e) => e.statusCode === 422 && e.code === 'VALIDATION_ERROR' && e.details?.[0]?.issue === 'PASSWORD_TOO_LONG',
  );

  // 3. Surrogate pairs / emoji count by Unicode code point, NOT UTF-16 .length
  const emoji8Utf16Is16 = '😀'.repeat(8);
  assert.equal(emoji8Utf16Is16.length, 16);
  assert.equal(countUnicodeCodePoints(emoji8Utf16Is16), 8);
  assert.throws(
    () => validateNewPasswordPolicy(emoji8Utf16Is16),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );

  const emoji15 = '😀'.repeat(15);
  assert.equal(emoji15.length, 30);
  assert.equal(countUnicodeCodePoints(emoji15), 15);
  assert.equal(validateNewPasswordPolicy(emoji15), emoji15);

  const emoji128 = '🔐'.repeat(128);
  assert.equal(emoji128.length, 256);
  assert.equal(countUnicodeCodePoints(emoji128), 128);
  assert.equal(validateNewPasswordPolicy(emoji128), emoji128);

  const emoji129 = '🔐'.repeat(129);
  assert.throws(
    () => validateNewPasswordPolicy(emoji129),
    (e) => e.code === 'VALIDATION_ERROR' && e.details?.[0]?.issue === 'PASSWORD_TOO_LONG',
  );

  // 4. NFD vs NFC equivalence & code-point counting AFTER NFC normalization
  // 14 NFC characters written in NFD using combining accents (16 UTF-16 code units, 14 NFC code points -> REJECT)
  const nfd14Nfc = 'e\u0301e\u0301abcdefghijkl';
  assert.equal(nfd14Nfc.length, 16);
  assert.equal(countUnicodeCodePoints(nfd14Nfc.normalize('NFC')), 14);
  assert.throws(
    () => validateNewPasswordPolicy(nfd14Nfc),
    (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_TOO_SHORT',
  );

  const vietnameseNfc = 'tôi học lập trình an toàn 2026'.normalize('NFC');
  const vietnameseNfd = vietnameseNfc.normalize('NFD');
  assert.notEqual(vietnameseNfc, vietnameseNfd);
  assert.equal(validateNewPasswordPolicy(vietnameseNfd), vietnameseNfc);
  assert.equal(normalizePasswordPreserveWhitespace(vietnameseNfd), vietnameseNfc);

  // 5. Leading/trailing spaces are preserved (no trimming, no truncation)
  const withEdgeSpaces = '  passphrase preserves leading trailing spaces  ';
  assert.equal(validateNewPasswordPolicy(withEdgeSpaces), withEdgeSpaces);
  const regDto = parseStrictDto(registerBodySchema, {
    email: 'spaces@example.com',
    password: withEdgeSpaces,
    displayName: 'Edge Space Tester',
  });
  assert.equal(regDto.password, withEdgeSpaces);

  // 6. Whitespace-only strings (>= 15 spaces) must be rejected as WEAK_OR_BLOCKED_PASSWORD
  for (const wsOnly of [' '.repeat(15), '\u00A0'.repeat(16), '   \u00A0   \u2003   ']) {
    assert.throws(
      () => validateNewPasswordPolicy(wsOnly),
      (e) => e.statusCode === 422 && e.code === 'WEAK_OR_BLOCKED_PASSWORD' && e.details?.[0]?.issue === 'PASSWORD_WHITESPACE_ONLY',
    );
  }

  // 7. NUL, C0, DEL, and C1 control characters must be rejected on both creation and login
  for (const ctrl of [
    'validprefix\u0000123456',
    'validprefix\n123456',
    'validprefix\r123456',
    'validprefix\u001B123456',
    'validprefix\u007F123456',
    'validprefix\u0085123456',
  ]) {
    assert.throws(
      () => validateNewPasswordPolicy(ctrl),
      (e) => e.code === 'VALIDATION_ERROR' && e.details?.[0]?.issue === 'DISALLOWED_CONTROL_CHAR',
    );
    assert.throws(
      () => validateLoginPasswordInput(ctrl),
      (e) => e.code === 'VALIDATION_ERROR' && e.details?.[0]?.issue === 'DISALLOWED_CONTROL_CHAR',
    );
    assert.throws(() => parseStrictDto(loginBodySchema, { email: 'u@example.com', password: ctrl }));
  }

  // 8. No forced character-class composition rules (pure lowercase passphrase >=15 allowed)
  const pureLowercasePassphrase = 'blue kettle mango cloud garden';
  assert.equal(validateNewPasswordPolicy(pureLowercasePassphrase), pureLowercasePassphrase);

  // 9. Internal blocklist entries >=15 code points rejected cleanly without leaking secret value
  for (const blockedCommon of [
    'password1234567',
    'Password1234567',
    '123456789012345',
    '000000000000000',
    'Correct Horse Battery Staple',
    'learnloop123456',
    'learnloop_admin',
    'admin@learnloop.local',
  ]) {
    assert.throws(
      () => validateNewPasswordPolicy(blockedCommon),
      (e) => {
        assert.equal(e.statusCode, 422);
        assert.equal(e.code, 'WEAK_OR_BLOCKED_PASSWORD');
        assert.equal(e.message.toLowerCase().includes(blockedCommon.toLowerCase()), false);
        assert.equal(JSON.stringify(e.details).toLowerCase().includes(blockedCommon.toLowerCase()), false);
        return true;
      },
      `Expected WEAK_OR_BLOCKED_PASSWORD for ${blockedCommon}`,
    );
  }

  // 10. Context-specific exact checks (email, local-part, username, displayName)
  const richCtx = {
    email: 'LongLocalAccountPart@Example.COM',
    username: 'UniqueHandle2026X',
    displayName: 'Nguyen Thi Bich Ngoc',
  };
  for (const ctxPassword of [
    'longlocalaccountpart@example.com',
    'LongLocalAccountPart',
    'uniquehandle2026x',
    'nguyen thi bich ngoc',
    'NguyenThiBichNgoc',
  ]) {
    assert.throws(
      () => validateNewPasswordPolicy(ctxPassword, richCtx),
      (e) => e.code === 'WEAK_OR_BLOCKED_PASSWORD',
      `Expected context block for ${ctxPassword}`,
    );
  }

  // 11. Valid strong passphrase merely containing substring ('learnloop' / 'admin' / local-part) NOT falsely rejected
  const validSubstrPassphrase = 'my longlocalaccountpart notebook stays private in spring 2026';
  assert.equal(validateNewPasswordPolicy(validSubstrPassphrase, richCtx), validSubstrPassphrase);
  assert.equal(
    validateNewPasswordPolicy('admin desk journal remains learnloop study safe', richCtx),
    'admin desk journal remains learnloop study safe',
  );

  // 12. Login input validation allows <15 chars & common words without blocklist while keeping 1..128 bounds & NFC
  assert.equal(validateLoginPasswordInput('x'), 'x');
  assert.equal(validateLoginPasswordInput('password'), 'password');
  assert.equal(validateLoginPasswordInput('e\u0301'), '\u00E9');
  assert.throws(() => validateLoginPasswordInput(''), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => validateLoginPasswordInput('z'.repeat(129)), (e) => e.code === 'VALIDATION_ERROR');
});

test('[RUNTIME CRYPTO / ARGON2ID] Password service enforces Argon2id m=19456 t=2 p=1, random salt, NFC/whitespace exact verify, rehash detection, and zero secret logging', async () => {
  assert.equal(ARGON2ID_OPTIONS.memoryCost, 19456);
  assert.equal(ARGON2ID_OPTIONS.timeCost, 2);
  assert.equal(ARGON2ID_OPTIONS.parallelism, 1);

  // 1. Hashing valid 15+ code point NFC password produces standard Argon2id PHC string with random per-password salt
  const rawNfd = '  Tiếng Việt An Toàn Có Khoảng Trắng 2026  '.normalize('NFD');
  const rawNfc = rawNfd.normalize('NFC');

  const hash1 = await hashNewPassword(rawNfd, { email: 'user@example.com', displayName: 'Learner One' });
  const hash2 = await hashNewPassword(rawNfc, { email: 'user@example.com', displayName: 'Learner One' });

  assert.notEqual(hash1, rawNfc);
  assert.notEqual(hash1, hash2);
  assert.equal(isArgon2idPhcHash(hash1), true);
  assert.ok(hash1.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
  assert.equal(needsPasswordRehash(hash1), false);

  // 2. Verify matches NFD & NFC equivalently while preserving leading/trailing whitespace strictly
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: rawNfc }), true);
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: rawNfd }), true);
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: rawNfc.trim() }), false);
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: 'wrong-passphrase-2026' }), false);

  // 3. Rehash helper & verify fail-closed for non-Argon2id or outdated cost params
  assert.equal(isArgon2idPhcHash('$argon2i$v=19$m=19456,t=2,p=1$salt$hash'), false);
  assert.equal(isArgon2idPhcHash('$2b$10$abcdef'), false);
  assert.equal(isArgon2idPhcHash(''), false);
  assert.equal(needsPasswordRehash('$argon2id$v=19$m=4096,t=2,p=1$c2FsdHNhbHRzYWx0$hash'), true);
  assert.equal(needsPasswordRehash('$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0$hash'), true);
  assert.equal(needsPasswordRehash('not-a-phc-hash'), true);
  assert.equal(await verifyPasswordHash({ encodedHash: '$argon2i$v=19$m=19456,t=2,p=1$c2FsdA$hash', rawPassword: rawNfc }), false);
  assert.equal(await verifyPasswordHash({ encodedHash: 'corrupted', rawPassword: rawNfc }), false);
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: `${rawNfc}\u0000` }), false);
  assert.equal(await verifyPasswordHash({ encodedHash: hash1, rawPassword: 'x'.repeat(129) }), false);

  // 4. Verify logger redacts password & passwordHash and never leaks secrets
  const capturedLogs = [];
  const logger = createLogger({ level: 'info', sink: (line) => capturedLogs.push(line) });
  logger.info('auth.password.updated', {
    userId: 42,
    password: rawNfc,
    passwordHash: hash1,
    action: 'password_change',
  });
  assert.equal(capturedLogs.length, 1);
  assert.equal(capturedLogs[0].includes(rawNfc), false);
  assert.equal(capturedLogs[0].includes(hash1), false);
  assert.equal(capturedLogs[0].includes('[REDACTED]'), true);
});

test('[IN-MEMORY MOCK HTTP] Login Origin Policy matrix and strict Cookie CSRF route separation', async (t) => {
  const allowedOrigins = ['http://localhost:5173'];
  const app = createFoundationApp({
    config: {
      TRUST_PROXY: false,
      JSON_BODY_LIMIT_BYTES: 65536,
      CORS_ALLOWED_ORIGINS: allowedOrigins,
    },
    registerRoutes(targetApp) {
      targetApp.post('/api/v1/auth/login', (req, res) => {
        res.status(200).json({ data: { loginReached: true } });
      });
      targetApp.get('/api/v1/auth/login', (req, res) => {
        res.status(200).json({ data: { loginSafeGetMetadata: true } });
      });
      targetApp.post('/api/v1/auth/refresh', (req, res) => {
        res.status(200).json({ data: { refreshReached: true } });
      });
      targetApp.post('/api/v1/auth/logout', (req, res) => {
        res.status(200).json({ data: { logoutReached: true } });
      });
      targetApp.post('/api/v1/auth/logout-all', (req, res) => {
        res.status(200).json({ data: { logoutAllReached: true } });
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const validJsonBody = JSON.stringify({ email: 'user@example.com', password: 'demo-login-pass' });

  // Verify helper handles cookie prefix & non-auth cookies cleanly
  assert.equal(hasLearnLoopAuthCookie('theme=dark; locale=vi'), false);
  assert.equal(hasLearnLoopAuthCookie('__Host-learnloop_refresh=opaque123; theme=dark'), true);
  assert.equal(hasLearnLoopAuthCookie('learnloop_session=abc'), true);
  assert.equal(hasLearnLoopAuthCookie('auth_session=xyz'), true);

  // 1. Browser Login valid (Origin allowlisted + JSON + X-CSRF-Protection: 1) -> 200 OK & NO CORS headers injected
  const okBrowser = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: 'http://localhost:5173',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(okBrowser.status, 200);
  assert.equal(okBrowser.headers.get('access-control-allow-origin'), null);

  // 2. Wrong Origin -> 403 CSRF_ORIGIN_MISMATCH
  const wrongOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await wrongOrigin.json()).error.code, 'CSRF_ORIGIN_MISMATCH');

  // 3. Origin: "null" (sandboxed iframe / data redirect) -> 403 CSRF_ORIGIN_NULL
  const nullOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: 'null',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(nullOrigin.status, 403);
  assert.equal((await nullOrigin.json()).error.code, 'CSRF_ORIGIN_NULL');

  // 4. Userinfo / Path / Query / Fragment / Trailing slash in Origin -> 403 CSRF_ORIGIN_MISMATCH
  for (const badOrigin of [
    'http://user:pass@localhost:5173',
    'http://evil@localhost:5173',
    'http://localhost:5173/login',
    'http://localhost:5173/',
    'http://localhost:5173?foo=bar',
    'http://localhost:5173#frag',
  ]) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        origin: badOrigin,
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: validJsonBody,
    });
    assert.equal(res.status, 403, `Expected 403 for Origin ${badOrigin}`);
    assert.equal((await res.json()).error.code, 'CSRF_ORIGIN_MISMATCH');
  }

  // 5. Missing Origin + valid Referer (with path & query) + JSON + X-CSRF-Protection: 1 -> 200 OK (even with auth cookie present)
  const validReferer = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      referer: 'http://localhost:5173/login?next=/dashboard',
      cookie: '__Host-learnloop_refresh=opaque-session-val',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(validReferer.status, 200);

  // 6. Missing Origin + missing Referer + JSON + X-CSRF-Protection: 1 + NO auth cookie -> 200 OK (even with browser-like User-Agent & non-auth cookie)
  for (const userAgent of ['curl/8.7.1', 'PostmanRuntime/7.40.0', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)']) {
    const apiClientNoCookie = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'user-agent': userAgent,
        cookie: 'theme=dark',
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: validJsonBody,
    });
    assert.equal(apiClientNoCookie.status, 200, `Expected 200 for cookie-free API client (UA=${userAgent})`);
  }

  // 7. Missing Origin + missing Referer + missing custom header -> 403 CSRF_HEADER_MISSING
  const noOriginNoHeader = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: validJsonBody,
  });
  assert.equal(noOriginNoHeader.status, 403);
  assert.equal((await noOriginNoHeader.json()).error.code, 'CSRF_HEADER_MISSING');

  // 8. Missing Origin + missing Referer + ambient LearnLoop auth cookie -> 403 CSRF_ORIGIN_MISSING
  for (const authCookie of [
    'learnloop_refresh=tok123',
    '__Host-learnloop_refresh=tok123',
    'learnloop_session=sess123',
    'auth_session=abc',
    'refresh_token=def',
  ]) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        cookie: authCookie,
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: validJsonBody,
    });
    assert.equal(res.status, 403, `Expected 403 for ambient auth cookie ${authCookie}`);
    assert.equal((await res.json()).error.code, 'CSRF_ORIGIN_MISSING');
  }

  // 9. Missing Origin + wrong / unsafe Referer -> 403 CSRF_ORIGIN_MISMATCH
  for (const badReferer of [
    'https://evil.example/login',
    'http://user:pass@localhost:5173/login',
    'http://@localhost:5173/login',
    'javascript:alert(1)',
  ]) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        referer: badReferer,
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: validJsonBody,
    });
    assert.equal(res.status, 403, `Expected 403 for bad Referer ${badReferer}`);
    assert.equal((await res.json()).error.code, 'CSRF_ORIGIN_MISMATCH');
  }

  // 10. Invalid Origin + valid Referer -> MUST reject 403 CSRF_ORIGIN_MISMATCH (no Referer fallback when Origin is present)
  const invalidOriginValidReferer = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      referer: 'http://localhost:5173/login',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(invalidOriginValidReferer.status, 403);
  assert.equal((await invalidOriginValidReferer.json()).error.code, 'CSRF_ORIGIN_MISMATCH');

  // 11. Empty Origin header ("") with valid Referer -> rejected (never silent fallback)
  const emptyOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: '',
      referer: 'http://localhost:5173/login',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: validJsonBody,
  });
  assert.equal(emptyOrigin.status, 403);
  assert.equal((await emptyOrigin.json()).error.code, 'CSRF_ORIGIN_MISSING');

  // 12 & 13. Non-JSON Content-Type (text/plain and x-www-form-urlencoded) -> 400 INVALID_CONTENT_TYPE
  for (const badContentType of ['text/plain', 'application/x-www-form-urlencoded']) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': badContentType,
        'x-csrf-protection': '1',
      },
      body: 'email=a@b.com&password=secret',
    });
    assert.equal(res.status, 400, `Expected 400 for Content-Type ${badContentType}`);
    assert.equal((await res.json()).error.code, 'INVALID_CONTENT_TYPE');
  }

  // 14 & 15. Missing or incorrect X-CSRF-Protection custom header on valid JSON+Origin -> 403 CSRF_HEADER_MISSING
  for (const csrfHeaderValue of [undefined, '0', 'true', '']) {
    const headers = {
      origin: 'http://localhost:5173',
      'content-type': 'application/json',
    };
    if (csrfHeaderValue !== undefined) {
      headers['x-csrf-protection'] = csrfHeaderValue;
    }
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers,
      body: validJsonBody,
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, 'CSRF_HEADER_MISSING');
  }

  // 16. Safe HTTP methods (GET/HEAD/OPTIONS) untouched by Login CSRF; Express 5 path variants still guarded
  assert.equal((await fetch(`${baseUrl}/api/v1/auth/login`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/v1/auth/login`, { method: 'HEAD' })).status, 200);
  assert.notEqual((await fetch(`${baseUrl}/api/v1/auth/login`, { method: 'OPTIONS' })).status, 403);
  assert.equal(
    (await fetch(`${baseUrl}/API/V1/AUTH/LOGIN/?x=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: validJsonBody,
    })).status,
    403,
  );
  for (const unsupportedMethod of ['PUT', 'PATCH', 'DELETE']) {
    const unsupportedRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: unsupportedMethod,
      headers: { 'content-type': 'application/json', 'x-csrf-protection': '1' },
      body: validJsonBody,
    });
    assert.equal(unsupportedRes.status, 403, `Expected 403 for ${unsupportedMethod} /api/v1/auth/login`);
    assert.equal((await unsupportedRes.json()).error.code, 'FORBIDDEN');
  }

  // 17. Cookie lifecycle routes (/refresh, /logout, /logout-all) NEVER get the missing-Origin exemption
  for (const cookiePath of ['/api/v1/auth/refresh', '/api/v1/auth/logout', '/api/v1/auth/logout-all']) {
    const missingOriginNoCookie = await fetch(`${baseUrl}${cookiePath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: '{}',
    });
    assert.equal(missingOriginNoCookie.status, 403, `Expected 403 for ${cookiePath} without Origin`);
    assert.equal((await missingOriginNoCookie.json()).error.code, 'CSRF_ORIGIN_MISSING');

    const missingOriginWithRefererOnly = await fetch(`${baseUrl}${cookiePath}`, {
      method: 'POST',
      headers: {
        referer: 'http://localhost:5173/dashboard',
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: '{}',
    });
    assert.equal(missingOriginWithRefererOnly.status, 403, `Expected 403 for ${cookiePath} with Referer-only`);
    assert.equal((await missingOriginWithRefererOnly.json()).error.code, 'CSRF_ORIGIN_MISSING');
  }
});

test('[IN-MEMORY MOCK HTTP] Error contract preserves 422 WEAK_OR_BLOCKED_PASSWORD vs structural VALIDATION_ERROR across Zod middleware without secret leaks', async (t) => {
  const allowedOrigins = ['http://localhost:5173'];
  const app = createFoundationApp({
    config: {
      TRUST_PROXY: false,
      JSON_BODY_LIMIT_BYTES: 65536,
      CORS_ALLOWED_ORIGINS: allowedOrigins,
    },
    registerRoutes(targetApp) {
      // Test-harness-only mock endpoints invoking real Zod schemas -> ZodError -> globalErrorHandler (mapZodError)
      targetApp.post('/api/v1/auth/register', (req, res) => {
        const dto = registerBodySchema.parse(req.body);
        res.status(201).json({ data: { email: dto.email } });
      });
      targetApp.post('/api/v1/auth/password-reset/confirm', (req, res) => {
        const schema = createPasswordResetConfirmBodySchema({
          email: 'learner@example.com',
          displayName: 'Learner Target',
        });
        const dto = schema.parse(req.body);
        res.status(200).json({ data: { tokenLen: dto.token.length } });
      });
      targetApp.post('/api/v1/auth/login', (req, res) => {
        const dto = loginBodySchema.parse(req.body);
        res.status(200).json({ data: { email: dto.email, acceptedShortPassword: dto.password.length < 15 } });
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  function assertSafeErrorEnvelope(payloadJson, secretSubstrings = []) {
    assert.equal(typeof payloadJson.error, 'object');
    assert.equal(typeof payloadJson.error.code, 'string');
    assert.equal(typeof payloadJson.error.message, 'string');
    assert.equal(payloadJson.error.stack, undefined);
    const rawText = JSON.stringify(payloadJson).toLowerCase();
    assert.equal(rawText.includes('$argon2'), false);
    assert.equal(rawText.includes('internal_password_blocklist'), false);
    assert.equal(rawText.includes('stack'), false);
    for (const secret of secretSubstrings) {
      if (secret && secret.trim().length > 0) {
        assert.equal(rawText.includes(secret.toLowerCase()), false, `Error response leaked forbidden string: ${secret}`);
      }
    }
  }

  // 1. New password < 15 code points -> HTTP 422 WEAK_OR_BLOCKED_PASSWORD (ZodError must NOT mask it as VALIDATION_ERROR)
  for (const [pathUrl, payload, secret] of [
    ['/api/v1/auth/register', { email: 'u@example.com', password: 'Under15Chars!', displayName: 'Learner' }, 'Under15Chars!'],
    ['/api/v1/auth/password-reset/confirm', { token: 't'.repeat(32), newPassword: 'Under15Chars!' }, 'Under15Chars!'],
  ]) {
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'WEAK_OR_BLOCKED_PASSWORD');
    assertSafeErrorEnvelope(body, [secret]);
  }

  // 2. Whitespace-only >= 15 -> HTTP 422 WEAK_OR_BLOCKED_PASSWORD
  const wsRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'u@example.com', password: '               ', displayName: 'Learner' }),
  });
  assert.equal(wsRes.status, 422);
  const wsBody = await wsRes.json();
  assert.equal(wsBody.error.code, 'WEAK_OR_BLOCKED_PASSWORD');
  assertSafeErrorEnvelope(wsBody);

  // 3. Internal & context-specific blocklist -> HTTP 422 WEAK_OR_BLOCKED_PASSWORD without leaking password/email/blocklist
  for (const [pathUrl, payload, secret] of [
    ['/api/v1/auth/register', { email: 'u@example.com', password: 'password1234567', displayName: 'Learner' }, 'password1234567'],
    ['/api/v1/auth/register', { email: 'LongUniqueEmailUser@Example.COM', password: 'LongUniqueEmailUser', displayName: 'Learner' }, 'LongUniqueEmailUser'],
    ['/api/v1/auth/password-reset/confirm', { token: 't'.repeat(32), newPassword: 'learner@example.com' }, 'learner@example.com'],
  ]) {
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'WEAK_OR_BLOCKED_PASSWORD');
    assertSafeErrorEnvelope(body, [secret]);
  }

  // 4. Missing field, wrong type, unknown field, and structural+weak combo -> HTTP 422 VALIDATION_ERROR
  for (const badPayload of [
    { email: 'u@example.com', displayName: 'MissingPassword' },
    { email: 'u@example.com', password: 123456789012345, displayName: 'WrongType' },
    { email: 'u@example.com', password: 'ValidLongUniquePass!2026', displayName: 'ExtraRole', role: 'platform_admin' },
    { email: 'not-an-email', password: 'short', displayName: 'BadEmailAndWeak' },
  ]) {
    const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(badPayload),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assertSafeErrorEnvelope(body);
  }

  // 5. Over max (> 128 code points) -> HTTP 422 VALIDATION_ERROR (PASSWORD_TOO_LONG), no input echoed
  const overMaxSecret = `UniqueSecretPrefix_${'Z'.repeat(120)}`;
  for (const [pathUrl, payload] of [
    ['/api/v1/auth/register', { email: 'u@example.com', password: overMaxSecret, displayName: 'Learner' }],
    ['/api/v1/auth/login', { email: 'u@example.com', password: overMaxSecret }],
  ]) {
    const res = await fetch(`${baseUrl}${pathUrl}`, {
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': 'application/json',
        'x-csrf-protection': '1',
      },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.equal(body.error.details?.[0]?.issue, 'PASSWORD_TOO_LONG');
    assertSafeErrorEnvelope(body, [overMaxSecret, 'UniqueSecretPrefix_']);
  }

  // 6. Login short valid password still passes without min-15 or blocklist
  const shortLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      origin: 'http://localhost:5173',
      'content-type': 'application/json',
      'x-csrf-protection': '1',
    },
    body: JSON.stringify({ email: 'u@example.com', password: 'x' }),
  });
  assert.equal(shortLoginRes.status, 200);
  assert.equal((await shortLoginRes.json()).data.acceptedShortPassword, true);

  // 7. No standalone password-change HTTP endpoint exists in V1 foundation (404 ROUTE_NOT_FOUND)
  const noPasswordChangeRes = await fetch(`${baseUrl}/api/v1/auth/password-change`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'old', newPassword: 'ValidLongUniquePass!2026' }),
  });
  assert.equal(noPasswordChangeRes.status, 404);
  assert.equal((await noPasswordChangeRes.json()).error.code, 'ROUTE_NOT_FOUND');
});
