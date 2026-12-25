import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { createLogger, resolveLogFormat } from '../../src/infra/logger.js';
import { createAccessLogMiddleware } from '../../src/http/middleware/access-log.js';
import { requestIdMiddleware } from '../../src/http/middleware/request-id.js';
import { describeEnvFiles, loadEnvFiles } from '../../src/config/env-files.js';

const capture = (format) => {
  const lines = [];
  return { lines, logger: createLogger({ format, color: false, sink: (line) => lines.push(line) }) };
};

test('pretty format is selected only for local development', () => {
  assert.equal(resolveLogFormat({ NODE_ENV: 'development', APP_ENV: 'development' }), 'pretty');
  for (const env of [
    { NODE_ENV: 'production', APP_ENV: 'production' },
    { NODE_ENV: 'production', APP_ENV: 'staging' },
    { NODE_ENV: 'test', APP_ENV: 'test' },
    { NODE_ENV: 'development', APP_ENV: 'test' },
    {},
  ]) assert.equal(resolveLogFormat(env), 'json');
});

test('pretty output redacts secrets and PII and cannot be split by injected newlines', () => {
  const { lines, logger } = capture('pretty');
  logger.warn('login\nFAKE ERROR line for a@example.com', {
    password: 'hunter2-secret',
    accessToken: 'abc123',
    note: 'x\ny',
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].includes('\n'), false);
  assert.match(lines[0], / WARN  login FAKE ERROR line for \[REDACTED_EMAIL\] /);
  for (const secret of ['hunter2-secret', 'abc123', 'a@example.com']) assert.equal(lines[0].includes(secret), false);
});

test('stack frames appear in pretty output without the error message, never in JSON', () => {
  const error = new Error("Duplicate entry 'private-value'\n    at private-value-2");
  const pretty = capture('pretty');
  pretty.logger.error('boom', { requestId: 'r1' }, { error });
  assert.match(pretty.lines[0], /requestId=r1\n {4}Error\n {6}at /);
  assert.equal(pretty.lines[0].includes('private-value'), false);

  const json = capture('json');
  json.logger.error('boom', { requestId: 'r1' }, { error });
  assert.deepEqual(Object.keys(JSON.parse(json.lines[0])), ['timestampUtc', 'level', 'message', 'context']);
  assert.equal(json.lines[0].includes('private-value'), false);
});

test('access log records method, status, duration and requestId but no URL or request data', async (t) => {
  const { lines, logger } = capture('json');
  const app = express();
  // The real request ID middleware, so the client value arrives exactly as in production code.
  const clientToken = 'synthetic-token_AbC123.def456-GHI789';
  const seen = [];
  app.use(requestIdMiddleware);
  app.use((req, res, next) => {
    seen.push({ requestId: req.requestId, clientCorrelationId: req.clientCorrelationId });
    next();
  });
  app.use(createAccessLogMiddleware({ logger }));
  app.post('/users/:userId/ok', (req, res) => res.send('ok'));
  app.get('/fail', (req, res) => res.status(500).send('no'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const requests = [
    ['/users/synthetic-id-4711/ok?token=synthetic-query-token&email=someone@example.com', {
      method: 'POST',
      headers: { authorization: 'Bearer synthetic-header-token', cookie: 'sid=synthetic-cookie' },
      body: 'synthetic-body',
    }],
    ['/fail'],
    ['/missing/someone%40example.com'],
  ];
  const responseIds = [];
  for (const [url, options = {}] of requests) {
    const response = await fetch(base + url, {
      ...options,
      headers: { ...options.headers, 'x-request-id': clientToken },
    });
    responseIds.push(response.headers.get('x-request-id'));
    await response.text();
  }
  await new Promise((resolve) => setImmediate(resolve));

  const entries = lines.map((line) => JSON.parse(line));
  assert.deepEqual(entries.map((entry) => entry.level), ['info', 'error', 'warn']);
  for (const [index, expected] of ['POST 200', 'GET 500', 'GET 404'].entries()) {
    assert.match(entries[index].message, new RegExp(`^${expected} \\d+\\.\\dms$`));
    // The client value was accepted upstream, yet only the server-generated ID is logged.
    assert.equal(seen[index].clientCorrelationId, clientToken);
    assert.match(responseIds[index], /^[0-9a-f-]{36}$/);
    assert.deepEqual(entries[index].context, { requestId: responseIds[index] });
  }
  const output = lines.join('\n');
  for (const leaked of ['/users', '/fail', '/missing', 'synthetic-', 'someone', 'example.com']) {
    assert.equal(output.includes(leaked), false, `access log leaked ${leaked}`);
  }
});

test('access log marks an aborted request and never lets a logger failure reach the request', () => {
  const run = (logger) => {
    let onClose;
    let nextCalled = false;
    const res = { statusCode: 200, writableFinished: false, once: (event, handler) => { onClose = handler; } };
    createAccessLogMiddleware({ logger, now: () => 0n })(
      { method: 'GET', originalUrl: '/users/synthetic-id', requestId: 'req-2', clientCorrelationId: 'synthetic-token' },
      res,
      () => { nextCalled = true; },
    );
    assert.equal(nextCalled, true);
    onClose();
  };
  const { lines, logger } = capture('json');
  run(logger);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.level, 'warn');
  assert.equal(entry.message, 'GET 200 0.0ms');
  assert.deepEqual(entry.context, { requestId: 'req-2', aborted: true });
  assert.doesNotThrow(() => run({ warn() { throw new Error('sink failed'); } }));
});

test('env files are optional, reported accurately, and loaded with later-file precedence', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'll-env-'));
  const baseDir = path.join(root, 'backend');
  mkdirSync(baseDir);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.equal(describeEnvFiles('development', { baseDir }).present.length, 0);
  writeFileSync(path.join(root, '.env'), '');
  const onlyRoot = describeEnvFiles('development', { baseDir });
  assert.deepEqual(onlyRoot.present.map((file) => file.label), ['.env (project root)']);
  assert.deepEqual(onlyRoot.missing.map((file) => file.label), ['backend/.env']);

  writeFileSync(path.join(baseDir, '.env'), '');
  const loaded = [];
  loadEnvFiles('development', { baseDir, execArgv: [], load: (file) => loaded.push(file) });
  // loadEnvFile never overrides, so the overriding (root) file is loaded first.
  assert.deepEqual(loaded, [path.join(root, '.env'), path.join(baseDir, '.env')]);

  loaded.length = 0;
  loadEnvFiles('development', { baseDir, execArgv: ['--env-file=x'], load: (file) => loaded.push(file) });
  assert.deepEqual(loaded, []);
});
