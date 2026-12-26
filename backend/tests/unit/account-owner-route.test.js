import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAccountOwnerIpPreParserMiddleware, createAccountOwnerRouter } from '../../src/modules/identity/account-owner.routes.js';
import { createGlobalErrorHandler, notFoundHandler } from '../../src/http/error-handler.js';

async function withServer(run) {
  const calls = [];
  const app = express();
  const ipLimiter = (_req, _res, next) => next();
  const actorLimiter = (req, _res, next) => { calls.push(['actor-limit', req.auth?.userId]); next(); };
  const auth = (req, _res, next) => { req.auth = { userId: 17, tokenVersion: '9' }; next(); };
  app.use('/api/v1/users', createAccountOwnerIpPreParserMiddleware({ accountClosureIpLimiter: ipLimiter }));
  app.use('/api/v1/users', createAccountOwnerRouter({
    accountLifecycleService: { async selfDelete(input) { calls.push(input); return { statusCode: 200, data: { status: 'disabled_pseudonymized' } }; } },
    authenticateMiddleware: auth,
    accountClosureActorLimiter: actorLimiter,
    allowedOrigins: ['https://learnloop.example'],
    cookieSecure: false,
    jsonBodyLimit: '32kb',
  }));
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  try { await run(`http://127.0.0.1:${server.address().port}`, calls); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('route enforces exact Origin and CSRF header before invoking closure', async () => {
  await withServer(async (base, calls) => {
    const invalidOrigin = await fetch(`${base}/api/v1/users/me/delete-request`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://attacker.example', 'x-csrf-protection': '1' }, body: JSON.stringify({ confirmation: true, currentPassword: 'safe-test-value' }) });
    assert.equal(invalidOrigin.status, 403);
    assert.equal(calls.length, 0);
    const success = await fetch(`${base}/api/v1/users/me/delete-request`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://learnloop.example', 'x-csrf-protection': '1' }, body: JSON.stringify({ confirmation: true, currentPassword: 'safe-test-value' }) });
    assert.equal(success.status, 200);
    assert.equal((await success.json()).data.status, 'disabled_pseudonymized');
    assert.match(success.headers.get('set-cookie'), /learnloop_refresh=;.*Expires=Thu, 01 Jan 1970/u);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], ['actor-limit', 17]);
    assert.equal(calls[1].authContext.userId, 17);
    assert.equal(Object.hasOwn(calls[1], 'targetUserId'), false);
  });
});

test('route rejects target override and unapproved fields', async () => {
  await withServer(async (base, calls) => {
    const response = await fetch(`${base}/api/v1/users/me/delete-request`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://learnloop.example', 'x-csrf-protection': '1' }, body: JSON.stringify({ confirmation: true, currentPassword: 'safe-test-value', targetUserId: '18' }) });
    assert.equal(response.status, 422);
    assert.deepEqual(calls, [['actor-limit', 17]]);
  });
});

test('pre-parser matches mixed-case, query-string, and percent-encoded paths and rejects malformed encoding', async () => {
  let ipHits = 0;
  const app = express();
  app.use('/api/v1/users', createAccountOwnerIpPreParserMiddleware({ accountClosureIpLimiter: (_req, _res, next) => { ipHits += 1; next(); } }));
  app.use('/api/v1/users', createAccountOwnerRouter({
    accountLifecycleService: { async selfDelete() { return { statusCode: 200, data: { status: 'disabled_pseudonymized' } }; } },
    authenticateMiddleware: (req, _res, next) => { req.auth = { userId: 17, tokenVersion: '9' }; next(); },
    accountClosureActorLimiter: (_req, _res, next) => next(),
    allowedOrigins: ['https://learnloop.example'],
    cookieSecure: false,
    jsonBodyLimit: '32kb',
  }));
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { 'content-type': 'application/json', origin: 'https://learnloop.example', 'x-csrf-protection': '1' };
    const body = JSON.stringify({ confirmation: true, currentPassword: 'safe-test-value' });
    assert.equal((await fetch(`${base}/api/v1/users/ME/delete-request`, { method: 'POST', headers, body })).status, 200);
    assert.equal((await fetch(`${base}/api/v1/users/Me/Delete-Request?tab=security`, { method: 'POST', headers, body })).status, 200);
    // Express 5 does not route raw %6de to /me, so the router safely returns 404 while pre-parser still counts the decoded path.
    assert.equal((await fetch(`${base}/api/v1/users/%6de/delete-request`, { method: 'POST', headers, body })).status, 404);
    assert.equal(ipHits, 3);
    assert.equal((await fetch(`${base}/api/v1/users/me/other`, { method: 'POST', headers, body })).status, 404);
    assert.equal(ipHits, 3);
    const malformed = await fetch(`${base}/api/v1/users/%ZZ/delete-request`, { method: 'POST', headers, body });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, 'INVALID_REQUEST_URI');
    assert.equal(ipHits, 3);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
