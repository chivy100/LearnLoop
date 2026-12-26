import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { mapDatabaseError } from '../../src/shared/errors/app-error.js';
import { createDuplicateSubmissionGuard } from '../../src/http/middleware/duplicate-guard.js';

async function listen(t, { guard, handler }) {
  const app = express();
  app.post('/things', express.json(), (req, _res, next) => {
    req.auth = { userId: Number(req.get('x-user') ?? 1) };
    req.requestId = req.get('x-request') ?? 'r';
    next();
  }, guard, handler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return async (body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/things`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
}

test('R-06: identical creates run once; another body, another person or a later time run again', async (t) => {
  let created = 0;
  let clock = 1000;
  const post = await listen(t, {
    guard: createDuplicateSubmissionGuard({ windowMs: 5000, now: () => clock }),
    handler: async (req, res) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      created += 1;
      res.status(201).json({ data: { id: created }, meta: { requestId: req.requestId } });
    },
  });
  const [first, second] = await Promise.all([post({ a: 1 }, { 'x-request': 'one' }), post({ a: 1 }, { 'x-request': 'two' })]);
  assert.equal(created, 1);
  assert.deepEqual([first.status, second.status], [201, 201]);
  assert.equal(first.body.data.id, second.body.data.id);
  assert.deepEqual([first.body.meta.requestId, second.body.meta.requestId].sort(), ['one', 'two']);
  await post({ a: 2 });
  await post({ a: 1 }, { 'x-user': '2' });
  assert.equal(created, 3);
  clock += 5001;
  await post({ a: 1 });
  assert.equal(created, 4);
});

test('R-06: a failed create is not remembered', async (t) => {
  let calls = 0;
  const post = await listen(t, {
    guard: createDuplicateSubmissionGuard(),
    handler: (_req, res) => {
      calls += 1;
      res.status(calls === 1 ? 503 : 201).json({ data: {} });
    },
  });
  assert.equal((await post({})).status, 503);
  assert.equal((await post({})).status, 201);
});

test('R-05: lost database connections map to 503', () => {
  for (const code of ['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_SHUTDOWN']) {
    assert.equal(mapDatabaseError(Object.assign(new Error('x'), { code })).statusCode, 503);
  }
  assert.equal(mapDatabaseError(new Error('x')), null);
});
