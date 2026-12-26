import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import test, { after } from 'node:test';
import { z } from 'zod';
import { createDbGateway } from '../../src/db/gateway.js';
import { createMysqlTlsConnectionOptions } from '../../src/db/mysql-tls.js';
import { createFoundationApp } from '../../src/http/app.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createContentTypeGuard, requireJsonContentType } from '../../src/http/error-handler.js';
import { createLogger } from '../../src/infra/logger.js';

const tlsFixtureDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'learnloop-mysql-tls-'));
const tlsFixtureCaPath = path.join(tlsFixtureDirectory, 'test-ca.pem');
fs.writeFileSync(tlsFixtureCaPath, tls.rootCertificates[1], 'utf8');
after(() => fs.rmSync(tlsFixtureDirectory, { recursive: true, force: true }));

test('[PURE UNIT] MySQL TLS config routes TCP separately and requires strict DNS identity verification', () => {
  let routed;
  const options = createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1',
    port: 3307,
    tlsServerName: 'mysql80-2.local',
    caPath: tlsFixtureCaPath,
    connect: (target) => { routed = target; return { target }; },
  });
  assert.equal(options.host, 'mysql80-2.local');
  assert.equal(options.port, 3307);
  assert.deepEqual(options.stream().target, { host: '127.0.0.1', port: 3307 });
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.equal(options.ssl.verifyIdentity, true);
  assert.ok(options.ssl.ca.includes('BEGIN CERTIFICATE'));
  assert.throws(() => createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: 3307, tlsServerName: '127.0.0.1', caPath: tlsFixtureCaPath,
  }), /must be a DNS name/);
  const invalidCaPath = path.join(tlsFixtureDirectory, 'invalid-ca.pem');
  fs.writeFileSync(invalidCaPath, 'not a PEM certificate', 'utf8');
  assert.throws(() => createMysqlTlsConnectionOptions({
    networkHost: '127.0.0.1', port: 3307, tlsServerName: 'mysql80-2.local', caPath: invalidCaPath,
  }), /could not be read as a valid CA certificate/);
  assert.deepEqual(routed, { host: '127.0.0.1', port: 3307 });
});

test('[PURE UNIT] Node TLS hostname verifier accepts matching DNS SAN and rejects mismatch', () => {
  assert.equal(tls.checkServerIdentity('ChivasV', { subjectaltname: 'DNS:ChivasV' }), undefined);
  const mismatch = tls.checkServerIdentity('ChivasV', { subjectaltname: 'DNS:other-host' });
  assert.equal(mismatch.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
});

test('[STATIC UNIT] provisioning connection sites share strict TLS and do not enable public key retrieval', () => {
  const helper = fs.readFileSync(new URL('../../../scripts/provisioning/provision-learnloop-local.mjs', import.meta.url), 'utf8');
  const gateway = fs.readFileSync(new URL('../../src/db/gateway.js', import.meta.url), 'utf8');
  assert.equal((helper.match(/mysql\.createConnection\(/g) ?? []).length, 3);
  assert.equal((helper.match(/\.\.\.tlsOptions/g) ?? []).length, 3);
  assert.match(helper, /MYSQL_TLS_SERVER_NAME/);
  assert.match(helper, /MYSQL_SSL_CA/);
  assert.match(gateway, /createMysqlTlsConnectionOptions/);
  assert.doesNotMatch(helper + gateway, /allowPublicKeyRetrieval\s*:\s*true/);
  const mysql2Connection = fs.readFileSync(new URL('../../node_modules/mysql2/lib/base/connection.js', import.meta.url), 'utf8');
  assert.match(mysql2Connection, /Net\.isIP\(this\.config\.host\)[\s\S]{0,100}\? undefined/);
  assert.match(mysql2Connection, /checkServerIdentity:\s*verifyIdentity\s*\?\s*Tls\.checkServerIdentity/);
  assert.match(mysql2Connection, /if \(typeof servername === 'string' && verifyIdentity\)/);
});
import {
  coercePositiveIntId,
  formatUtcIsoString,
  isValidCalendarDateString,
  normalizeCalendarDateInput,
  parseMysqlUtcDatetime3,
  toMysqlUtcDatetime3,
} from '../../src/shared/date-helpers.js';

test('[PURE UNIT] date-helpers enforces calendar DATE boundaries vs DATETIME(3) UTC without timezone shift', () => {
  assert.equal(isValidCalendarDateString('2024-02-29'), true);
  assert.equal(isValidCalendarDateString('2026-02-29'), false);
  assert.equal(isValidCalendarDateString('2026-02-30'), false);
  assert.equal(isValidCalendarDateString('2025-04-31'), false);
  assert.equal(isValidCalendarDateString('2026-03-01T00:00:00Z'), false);

  assert.equal(normalizeCalendarDateInput('2026-12-15', 'targetDate'), '2026-12-15');
  assert.throws(() => normalizeCalendarDateInput('2026-02-29', 'targetDate'), (e) => e.code === 'INVALID_CALENDAR_DATE');

  assert.equal(formatUtcIsoString('2026-12-15T10:30:00.000+07:00'), '2026-12-15T03:30:00.000Z');
  assert.throws(() => formatUtcIsoString('2026-12-15'), /Pure calendar DATE/);
  assert.throws(() => formatUtcIsoString('2026-12-15T10:30:00'), /explicit timezone offset/);

  assert.equal(toMysqlUtcDatetime3('2026-12-15T03:30:00.125Z'), '2026-12-15 03:30:00.125');
  assert.equal(parseMysqlUtcDatetime3('2026-12-15 03:30:00.125'), '2026-12-15T03:30:00.125Z');

  // Leap-year & impossible timestamp rollover prevention (zero JS Date silent rollover)
  assert.equal(formatUtcIsoString('2024-02-29T23:59:59.999Z'), '2024-02-29T23:59:59.999Z');
  assert.equal(parseMysqlUtcDatetime3('2024-02-29 23:59:59.999'), '2024-02-29T23:59:59.999Z');
  for (const badIso of [
    '2026-02-29T10:00:00Z',
    '2026-02-30T10:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-04-31T00:00:00Z',
    '2026-03-01T25:00:00Z',
    '2026-03-01T10:60:00Z',
    '2026-03-01T10:00:60Z',
  ]) {
    assert.throws(() => formatUtcIsoString(badIso), (e) => e.statusCode === 422, `Expected 422 for ${badIso}`);
  }
  for (const badMysql of [
    '2026-02-30 10:00:00',
    '2026-13-01 00:00:00',
    '2026-03-01 24:00:00',
    '2026-03-01 10:60:00',
    '2026-03-01 10:00:61',
  ]) {
    assert.throws(() => parseMysqlUtcDatetime3(badMysql), (e) => e.statusCode === 500, `Expected 500 for ${badMysql}`);
  }

  assert.equal(coercePositiveIntId('42'), 42);
  assert.throws(() => coercePositiveIntId('-1'), (e) => e.statusCode === 422);
});

test('[IN-MEMORY MOCK HTTP] error-envelope maps 400 JSON/Content-Type, 413, 422 Zod, 503 deadlock/timeout, and 500 safely without HTML', async (t) => {
  const logs = [];
  const logger = createLogger({ level: 'error', sink: (line) => logs.push(JSON.parse(line)) });

  const app = createFoundationApp({
    config: { TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 128 },
    logger,
    registerRoutes(targetApp) {
      targetApp.post('/api/v1/test/strict-json', requireJsonContentType, (req, res) => {
        const dto = z.strictObject({ name: z.string().min(2) }).parse(req.body);
        res.status(200).json({ data: dto });
      });
      targetApp.post(
        '/api/v1/test/csv-upload',
        createContentTypeGuard({ allowedTypes: ['multipart/form-data'], allowEmptyBody: false }),
        (req, res) => {
          res.status(200).json({ data: { csvAccepted: true } });
        },
      );
      targetApp.get('/api/v1/test/deadlock', () => {
        const err = new Error('Deadlock found when trying to get lock');
        err.errno = 1213;
        throw err;
      });
      targetApp.get('/api/v1/test/lock-timeout', () => {
        const err = new Error('Lock wait timeout exceeded');
        err.errno = 1205;
        throw err;
      });
      targetApp.get('/api/v1/test/crash', () => {
        throw new Error('RAW SQL: SELECT password_hash FROM credentials WHERE secret=abc');
      });
    },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. Invalid Content-Type -> 400 INVALID_CONTENT_TYPE (NOT 415); empty body without Content-Type allowed & multipart route opt-in works
  const formRes = await fetch(`${baseUrl}/api/v1/test/strict-json`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'name=Alice',
  });
  assert.equal(formRes.status, 400);
  assert.equal((await formRes.json()).error.code, 'INVALID_CONTENT_TYPE');

  const emptyPostStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port: server.address().port, path: '/api/v1/test/strict-json', method: 'POST' },
      (res) => resolve(res.statusCode),
    );
    req.on('error', reject);
    req.end();
  });
  // Passes Content-Type guard on empty-body POST and fails Zod validation (422) rather than 400 INVALID_CONTENT_TYPE
  assert.equal(emptyPostStatus, 422);

  const multipartRes = await fetch(`${baseUrl}/api/v1/test/csv-upload`, {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=---abc' },
    body: '-----abc--\r\n',
  });
  assert.equal(multipartRes.status, 200);
  const badCsvTypeRes = await fetch(`${baseUrl}/api/v1/test/csv-upload`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(badCsvTypeRes.status, 400);

  // 2. Application JSON with charset=utf-8 accepted
  const validJsonRes = await fetch(`${baseUrl}/api/v1/test/strict-json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ name: 'Alice' }),
  });
  assert.equal(validJsonRes.status, 200);

  // 3. Malformed JSON syntax -> 400 INVALID_JSON_SYNTAX
  const badJsonRes = await fetch(`${baseUrl}/api/v1/test/strict-json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"name": ',
  });
  assert.equal(badJsonRes.status, 400);
  assert.equal((await badJsonRes.json()).error.code, 'INVALID_JSON_SYNTAX');

  // 4. Payload too large (> 128 bytes) -> 413 PAYLOAD_TOO_LARGE
  const largeRes = await fetch(`${baseUrl}/api/v1/test/strict-json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'A'.repeat(300) }),
  });
  assert.equal(largeRes.status, 413);
  assert.equal((await largeRes.json()).error.code, 'PAYLOAD_TOO_LARGE');

  // 5. Valid JSON failing Zod strict schema -> 422 VALIDATION_ERROR
  const zodRes = await fetch(`${baseUrl}/api/v1/test/strict-json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'A', role: 'platform_admin' }),
  });
  assert.equal(zodRes.status, 422);
  assert.equal((await zodRes.json()).error.code, 'VALIDATION_ERROR');

  // 6. MySQL 1213 deadlock -> 503 TRANSIENT_DB_DEADLOCK + Retry-After: 1
  const dlRes = await fetch(`${baseUrl}/api/v1/test/deadlock`);
  assert.equal(dlRes.status, 503);
  assert.equal(dlRes.headers.get('retry-after'), '1');
  assert.equal((await dlRes.json()).error.code, 'TRANSIENT_DB_DEADLOCK');

  // 7. MySQL 1205 lock timeout -> 503 DB_LOCK_TIMEOUT
  const ltRes = await fetch(`${baseUrl}/api/v1/test/lock-timeout`);
  assert.equal(ltRes.status, 503);
  assert.equal((await ltRes.json()).error.code, 'DB_LOCK_TIMEOUT');

  // 8. Unexpected crash -> 500 INTERNAL_ERROR hiding internal SQL/secret
  const crashRes = await fetch(`${baseUrl}/api/v1/test/crash`);
  assert.equal(crashRes.status, 500);
  const crashJson = await crashRes.json();
  assert.equal(crashJson.error.code, 'INTERNAL_ERROR');
  assert.equal(JSON.stringify(crashJson).includes('password_hash'), false);
  assert.equal(logs.length, 1);
});

test('[IN-MEMORY MOCK HTTP] enforces 262144 UTF-8 bytes at cap-1, cap, and cap+1', async (t) => {
  const app = createFoundationApp({
    config: { TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 262144 },
    logger: createLogger({ level: 'error', sink: () => {} }),
    registerRoutes(targetApp) {
      targetApp.post('/api/v1/test/json-cap', (req, res) => {
        res.status(200).json({ data: { accepted: true } });
      });
    },
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const cap = 262144;
  const prefix = '{"value":"';
  const suffix = '"}';
  const fixedBytes = Buffer.byteLength(prefix) + Buffer.byteLength(suffix);
  const makeMultibyteBody = (targetBytes) => {
    const payloadBytes = targetBytes - fixedBytes;
    const body = `${prefix}${'é'.repeat(Math.floor(payloadBytes / 2))}${payloadBytes % 2 ? 'a' : ''}${suffix}`;
    assert.equal(Buffer.byteLength(body, 'utf8'), targetBytes);
    assert.ok(body.length < targetBytes, 'fixture demonstrates character count differs from UTF-8 byte count');
    return body;
  };

  for (const targetBytes of [cap - 1, cap]) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/test/json-cap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: makeMultibyteBody(targetBytes),
    });
    assert.equal(response.status, 200, `${targetBytes}-byte JSON should be accepted`);
    assert.deepEqual(await response.json(), { data: { accepted: true } });
  }

  const overCap = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/test/json-cap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: makeMultibyteBody(cap + 1),
  });
  assert.equal(overCap.status, 413);
  assert.equal((await overCap.json()).error.code, 'PAYLOAD_TOO_LARGE');
});

test('[IN-MEMORY MOCK] DbGateway Option P-A executes SET SESSION time_zone = +00:00 and fail-closes via destroy()', async () => {
  let capturedPoolOpts = null;
  const events = [];

  const healthyConn = {
    async execute(sql) {
      events.push(`execute:${sql}`);
      return [[], []];
    },
    async query(sql) {
      events.push(`query:${sql}`);
      return [[{ ok: 1 }], []];
    },
    async beginTransaction() {
      events.push('begin');
    },
    async commit() {
      events.push('commit');
    },
    async rollback() {
      events.push('rollback');
    },
    release() {
      events.push('release');
    },
    destroy() {
      events.push('destroy');
    },
  };

  const gateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_test_app',
      MYSQL_PASSWORD: 'synthetic-test-secret',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_CONNECTION_LIMIT: 5,
      MYSQL_SSL_CA: tlsFixtureCaPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    poolFactory(opts) {
      capturedPoolOpts = opts;
      return {
        async getConnection() {
          return healthyConn;
        },
        async end() {
          events.push('pool_end');
        },
      };
    },
  });

  await gateway.withConnection(async (conn) => {
    await conn.query('SELECT 1');
  });

  assert.equal(capturedPoolOpts.timezone, 'Z');
  assert.deepEqual(capturedPoolOpts.dateStrings, ['DATE']);
  assert.equal(capturedPoolOpts.multipleStatements, false);
  assert.equal(capturedPoolOpts.host, 'mysql80-2.local');
  assert.equal(capturedPoolOpts.ssl.rejectUnauthorized, true);
  assert.equal(capturedPoolOpts.ssl.verifyIdentity, true);
  assert.equal(typeof capturedPoolOpts.stream, 'function');
  assert.deepEqual(events, [
    "execute:SET SESSION time_zone = '+00:00'",
    'query:SELECT 1',
    'release',
  ]);

  // Fail-closed test 1: SET SESSION time_zone throws -> MUST destroy(), NEVER release()
  const initFailEvents = [];
  const initFailGateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_test_app',
      MYSQL_PASSWORD: 'synthetic-test-secret',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_SSL_CA: tlsFixtureCaPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    poolFactory: () => ({
      async getConnection() {
        return {
          async execute() {
            throw new Error('time_zone set failed');
          },
          release() {
            initFailEvents.push('release');
          },
          destroy() {
            initFailEvents.push('destroy');
          },
        };
      },
    }),
  });

  await assert.rejects(
    () => initFailGateway.withConnection(async () => 'never-reached'),
    (err) => err instanceof AppError && err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE',
  );
  assert.deepEqual(initFailEvents, ['destroy']);

  // Fail-closed test 2: rollback error -> MUST destroy(), NEVER release()
  const rollbackFailEvents = [];
  const rollbackFailGateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_test_app',
      MYSQL_PASSWORD: 'synthetic-test-secret',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_SSL_CA: tlsFixtureCaPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    poolFactory: () => ({
      async getConnection() {
        return {
          async execute() {
            return [[], []];
          },
          async beginTransaction() {},
          async rollback() {
            throw new Error('broken socket during rollback');
          },
          release() {
            rollbackFailEvents.push('release');
          },
          destroy() {
            rollbackFailEvents.push('destroy');
          },
        };
      },
    }),
  });

  await assert.rejects(
    () =>
      rollbackFailGateway.withTransaction(async () => {
        throw new Error('domain failure');
      }),
    /domain failure/,
  );
  assert.deepEqual(rollbackFailEvents, ['destroy']);
});

test('[PURE UNIT] DbGateway.close() is terminal, idempotent, and prevents lazy pool reopen', async () => {
  let poolCreatedCount = 0;
  let poolEndCount = 0;
  let resolveEnd;
  const endPromise = new Promise((resolve) => { resolveEnd = resolve; });

  const gateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_app',
      MYSQL_PASSWORD: 'synthetic_password_only',
      MYSQL_DATABASE: 'learnloop_test',
      MYSQL_CONNECTION_LIMIT: 2,
      MYSQL_SSL_CA: tlsFixtureCaPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    poolFactory: () => {
      poolCreatedCount += 1;
      return {
        async getConnection() {
          return {
            async execute() { return [[], []]; },
            async query() { return [[], []]; },
            release() {},
            destroy() {},
          };
        },
        end() {
          poolEndCount += 1;
          return endPromise;
        },
      };
    },
  });

  await gateway.withConnection(async (conn) => conn.query('SELECT 1'));
  assert.equal(poolCreatedCount, 1);

  const firstClose = gateway.close();
  const secondClose = gateway.close();
  resolveEnd();
  await Promise.all([firstClose, secondClose]);
  assert.equal(poolEndCount, 1, 'concurrent close() must invoke pool.end() exactly once');

  await assert.rejects(
    () => gateway.withConnection(async (conn) => conn.query('SELECT 1')),
    (err) => err?.statusCode === 503 && err?.code === 'SERVICE_UNAVAILABLE' && /closed/i.test(err.message),
  );
  await assert.rejects(
    () => gateway.withTransaction(async (tx) => tx.query('SELECT 1')),
    (err) => err?.statusCode === 503 && err?.code === 'SERVICE_UNAVAILABLE' && /closed/i.test(err.message),
  );
  assert.equal(poolCreatedCount, 1, 'post-close calls must never lazily reopen a pool');
});
