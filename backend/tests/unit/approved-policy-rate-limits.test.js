import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { createAuthRateLimiters } from '../../src/http/middleware/rate-limiter.js';
import { createAccountOwnerIpPreParserMiddleware } from '../../src/modules/identity/account-owner.routes.js';
import { createPlatformAdminIpPreParserMiddleware } from '../../src/modules/trust-governance/platform-admin.routes.js';

function invoke(middleware, req = {}) {
  return new Promise((resolve) => middleware({
    app: { get: () => false },
    socket: { remoteAddress: '127.0.0.7' },
    headers: {},
    ...req,
  }, {}, (error) => resolve(error ?? null)));
}

test('approved policy classes have isolated IP and actor stores and exact bounded capacities', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  assert.notEqual(limiters.platformAdminIpLimiter, limiters.accountClosureIpLimiter);
  const [platformIpStore, platformActorStore, closureIpStore, closureActorStore] = limiters.trackedStores.slice(-6, -2);
  const distinct = new Set([platformIpStore, platformActorStore, closureIpStore, closureActorStore]);
  assert.equal(distinct.size, 4, 'IP and actor limiters must not share BoundedMemoryStore instances');
  for (const store of distinct) {
    assert.equal(store.maxEntries, 10_000);
  }
});

test('Platform Admin IP and actor buckets enforce shared 60 and 30 limits', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  for (let i = 0; i < 60; i += 1) assert.equal(await invoke(limiters.platformAdminIpLimiter), null);
  assert.equal((await invoke(limiters.platformAdminIpLimiter))?.statusCode, 429);
  const req = { auth: { userId: 81 } };
  for (let i = 0; i < 30; i += 1) assert.equal(await invoke(limiters.platformAdminActorLimiter, req), null);
  assert.equal((await invoke(limiters.platformAdminActorLimiter, req))?.statusCode, 429);
  assert.equal((await invoke(limiters.platformAdminActorLimiter, { auth: { userId: 82 } })), null);
});

test('Account Owner closure counts failed step-up attempts against 10 and 5 policy buckets', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  for (let i = 0; i < 10; i += 1) assert.equal(await invoke(limiters.accountClosureIpLimiter), null);
  assert.equal((await invoke(limiters.accountClosureIpLimiter))?.statusCode, 429);
  const req = { auth: { userId: 91 } };
  for (let i = 0; i < 5; i += 1) assert.equal(await invoke(limiters.accountClosureActorLimiter, req), null);
  assert.equal((await invoke(limiters.accountClosureActorLimiter, req))?.statusCode, 429);
});

test('bounded store saturation and store exceptions fail closed without leaking details', async (t) => {
  const limiters = createAuthRateLimiters({ maxEntries: 1 });
  t.after(() => limiters.shutdown());
  assert.equal(await invoke(limiters.platformAdminIpLimiter), null);
  const denied = await invoke(limiters.platformAdminIpLimiter, { socket: { remoteAddress: '127.0.0.8' } });
  assert.equal(denied?.statusCode, 429);
  assert.equal(denied?.code, 'RATE_LIMIT_EXCEEDED');
  // IP store saturation must NOT block legitimate actor buckets.
  assert.equal(await invoke(limiters.platformAdminActorLimiter, { auth: { userId: 77 } }), null);
  const platformIpStore = limiters.trackedStores.at(-8);
  platformIpStore.consume = () => { throw new Error('private store detail'); };
  const unavailable = await invoke(limiters.platformAdminIpLimiter);
  assert.equal(unavailable?.statusCode, 503);
  assert.equal(unavailable?.code, 'SERVICE_UNAVAILABLE');
  assert.doesNotMatch(unavailable.message, /private store detail/u);
});

test('IP flood does not exhaust actor quota for platformAdmin or accountClosure', async (t) => {
  const limiters = createAuthRateLimiters({ maxEntries: 3 });
  t.after(() => limiters.shutdown());
  for (let i = 1; i <= 5; i += 1) {
    await invoke(limiters.platformAdminIpLimiter, { socket: { remoteAddress: `127.0.1.${i}` } });
    await invoke(limiters.accountClosureIpLimiter, { socket: { remoteAddress: `127.0.2.${i}` } });
  }
  assert.equal((await invoke(limiters.platformAdminIpLimiter, { socket: { remoteAddress: '127.0.1.99' } }))?.statusCode, 429);
  assert.equal((await invoke(limiters.accountClosureIpLimiter, { socket: { remoteAddress: '127.0.2.99' } }))?.statusCode, 429);
  assert.equal(await invoke(limiters.platformAdminActorLimiter, { auth: { userId: 501 } }), null);
  assert.equal(await invoke(limiters.accountClosureActorLimiter, { auth: { userId: 502 } }), null);
  for (const store of limiters.trackedStores.slice(-6, -2)) {
    assert.ok(store.getActiveEntryCount() <= 3);
  }
});

test('actor buckets reject missing or client-supplied identities', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  assert.equal((await invoke(limiters.platformAdminActorLimiter, { body: { userId: 10 } }))?.statusCode, 401);
  assert.equal((await invoke(limiters.accountClosureActorLimiter, { query: { userId: 10 } }))?.statusCode, 401);
});

test('concurrent actor requests cannot exceed the configured accepted count', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  const results = await Promise.all(Array.from({ length: 80 }, () => invoke(limiters.platformAdminActorLimiter, { auth: { userId: 101 } })));
  assert.equal(results.filter((error) => error === null).length, 30);
  assert.equal(results.filter((error) => error?.statusCode === 429).length, 50);
});

test('Platform Admin pre-parser shares one 60/15m IP bucket across all five mutation routes', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  const app = express();
  app.use('/api/v1/admin', createPlatformAdminIpPreParserMiddleware({ platformAdminIpLimiter: limiters.platformAdminIpLimiter }));
  app.use((_req, res) => res.sendStatus(204));
  app.use((err, _req, res, _next) => res.status(err.statusCode ?? 500).json({ code: err.code }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/admin`;
  const targets = [
    ['POST', '/orgs'],
    ['PATCH', '/orgs/33333333-3333-4333-8333-333333333333/status'],
    ['POST', '/orgs/33333333-3333-4333-8333-333333333333/org-admins'],
    ['PATCH', '/users/22222222-2222-4222-8222-222222222222/platform-roles'],
    ['PATCH', '/users/22222222-2222-4222-8222-222222222222/status'],
  ];
  for (let i = 0; i < 60; i += 1) {
    const [method, path] = targets[i % targets.length];
    const response = await fetch(`${base}${path}`, { method });
    assert.equal(response.status, 204);
  }
  const blocked = await fetch(`${base}${targets[0][1]}`, { method: targets[0][0] });
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'RATE_LIMIT_EXCEEDED');
});

test('Account Owner pre-parser normalizes trailing slash and shares the 10/15m IP bucket', async (t) => {
  const limiters = createAuthRateLimiters();
  t.after(() => limiters.shutdown());
  const app = express();
  app.use('/api/v1/users', createAccountOwnerIpPreParserMiddleware({ accountClosureIpLimiter: limiters.accountClosureIpLimiter }));
  app.use((_req, res) => res.sendStatus(204));
  app.use((err, _req, res, _next) => res.status(err.statusCode ?? 500).json({ code: err.code }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/users`;
  for (let i = 0; i < 10; i += 1) {
    const response = await fetch(`${base}${i % 2 === 0 ? '/me/delete-request' : '/me/delete-request/'}`, { method: 'POST' });
    assert.equal(response.status, 204);
  }
  const blocked = await fetch(`${base}/me/delete-request/`, { method: 'POST' });
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'RATE_LIMIT_EXCEEDED');
});
