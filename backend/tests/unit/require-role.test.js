import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { requireRole } from '../../src/http/middleware/require-role.js';
import { createMarketSourceRouter } from '../../src/modules/market/market-source.routes.js';
import { createPlatformModerationRouter } from '../../src/modules/community/community.routes.js';

const run = (middleware, auth) => {
  let outcome;
  middleware({ auth }, {}, (error) => { outcome = error ?? 'passed'; });
  return outcome;
};

test('requireRole answers 401 without a session, 403 for another role, and passes the listed roles', () => {
  const guard = requireRole('platform_admin', 'platform_moderator');
  assert.equal(run(guard, undefined).statusCode, 401);
  assert.equal(run(guard, { platformRoles: ['learner'] }).statusCode, 403);
  assert.equal(run(guard, {}).statusCode, 403);
  assert.equal(run(guard, { platformRoles: ['platform_moderator'] }), 'passed');
  assert.throws(() => requireRole(), /at least one role/);
});

test('guarded routes refuse the wrong role before any service is called', async () => {
  const calls = [];
  const service = new Proxy({}, { get: (_target, name) => async () => { calls.push(name); return {}; } });
  const authenticateMiddleware = (req, _res, next) => { req.auth = { userId: 9, platformRoles: ['learner'] }; next(); };
  const app = express();
  app.use('/sources', createMarketSourceRouter({ service, authenticateMiddleware }));
  app.use('/admin', createPlatformModerationRouter({ communityService: { platformModerationQueue: service.queue, moderateReport: service.act }, authenticateMiddleware }));
  app.use((error, _req, res, _next) => res.status(error.statusCode ?? 500).json({ error: { code: error.code } }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/sources', '/admin/moderation-queue']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 403, path);
      assert.equal((await response.json()).error.code, 'FORBIDDEN');
    }
    assert.deepEqual(calls, []);
  } finally {
    server.close();
  }
});
