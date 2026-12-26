import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler } from '../../src/http/error-handler.js';
import { createOnboardingContextualDismissalRouter } from '../../src/modules/onboarding/onboarding.routes.js';
import { parseContextualDismissalBody } from '../../src/modules/onboarding/contextual-dismissal.schemas.js';
import { createContextualDismissalService } from '../../src/modules/onboarding/contextual-dismissal.service.js';

const CONTEXT_KEY = 'market.sources.review';

test('contextual dismissal contract accepts only a bounded printable ASCII contextKey', () => {
  assert.deepEqual(parseContextualDismissalBody({ contextKey: CONTEXT_KEY }), { contextKey: CONTEXT_KEY });
  for (const payload of [
    undefined,
    null,
    [],
    {},
    { contextKey: '' },
    { contextKey: '   ' },
    { contextKey: 'é' },
    { contextKey: 'a'.repeat(101) },
    { contextKey: CONTEXT_KEY, userId: 99 },
  ]) {
    assert.throws(() => parseContextualDismissalBody(payload), (error) => error instanceof AppError && error.statusCode === 422);
  }
});

test('dismissal is owner-scoped from authenticated context and duplicate POST is idempotent', async () => {
  const calls = [];
  let transactions = 0;
  const service = createContextualDismissalService({
    dbGateway: {
      async withTransaction(callback) {
        transactions += 1;
        return callback({
          async execute(sql, params) {
            calls.push({ sql: sql.replace(/\s+/gu, ' ').trim(), params });
            return [{ affectedRows: 1 }];
          },
        });
      },
    },
  });

  assert.deepEqual(await service.dismiss({ authContext: { userId: 71 }, payload: { contextKey: CONTEXT_KEY } }), { contextKey: CONTEXT_KEY });
  assert.deepEqual(await service.dismiss({ authContext: { userId: 71 }, payload: { contextKey: CONTEXT_KEY } }), { contextKey: CONTEXT_KEY });
  assert.equal(transactions, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].params[0], 71);
  assert.equal(calls[0].params[1], CONTEXT_KEY);
  assert.match(calls[0].sql, /INSERT INTO user_contextual_dismissals \(user_id, context_key\)/u);
  assert.match(calls[0].sql, /ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at/u);
  assert.equal(calls[1].sql, calls[0].sql);
  assert.deepEqual(calls[1].params, calls[0].params);
});

test('missing authentication fails before database work and malformed payload is rejected', async () => {
  let dbCalls = 0;
  const service = createContextualDismissalService({
    dbGateway: { async withTransaction() { dbCalls += 1; } },
  });
  await assert.rejects(service.dismiss({ payload: { contextKey: CONTEXT_KEY } }), (error) => error.statusCode === 401);
  await assert.rejects(service.dismiss({ authContext: { userId: 71 }, payload: { contextKey: 'bad\nkey' } }), (error) => error.statusCode === 422);
  assert.equal(dbCalls, 0);
});

test('authenticated owner endpoint returns canonical 200 and never accepts client ownership', async (t) => {
  const calls = [];
  const router = createOnboardingContextualDismissalRouter({
    contextualDismissalService: {
      async dismiss(input) {
        calls.push(input);
        const parsed = parseContextualDismissalBody(input.payload);
        return { contextKey: parsed.contextKey };
      },
    },
    authenticateMiddleware: (req, _res, next) => { req.auth = { userId: 71 }; req.requestId = 'request-onb'; next(); },
    now: () => new Date('2026-12-20T12:00:00.000Z'),
  });
  const app = express();
  app.use('/api/v1/onboarding', router);
  app.use(createGlobalErrorHandler({ logger: null }));
  const server = http.createServer(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/api/v1/onboarding/contextual-dismissals`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contextKey: CONTEXT_KEY }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, { contextKey: CONTEXT_KEY });
  assert.deepEqual(calls, [{ authContext: { userId: 71 }, payload: { contextKey: CONTEXT_KEY } }]);

  const invalid = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ contextKey: CONTEXT_KEY, userId: 99 }),
  });
  assert.equal(invalid.status, 422);
  // The request schema rejects the extra field before the service is reached.
  assert.equal(calls.length, 1);
});
