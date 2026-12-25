import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import test, { after } from 'node:test';
import { createDbGateway } from '../../src/db/gateway.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'learnloop-bootstrap-lock-'));
const caPath = path.join(directory, 'test-ca.pem');
fs.writeFileSync(caPath, tls.rootCertificates[1], 'utf8');
after(() => fs.rmSync(directory, { recursive: true, force: true }));

function createGateway({ acquireResult = 1, releaseResult = 1, acquireError = null, rollbackError = null } = {}) {
  const events = [];
  const calls = [];
  const connection = {
    async execute(sql, params = []) {
      events.push(`execute:${sql}`);
      calls.push({ sql, params });
      if (sql.includes('GET_LOCK')) {
        if (acquireError) throw acquireError;
        return [[{ acquired: acquireResult }], []];
      }
      if (sql.includes('RELEASE_LOCK')) return [[{ released: releaseResult }], []];
      return [{ affectedRows: 1 }, []];
    },
    async beginTransaction() { events.push('begin'); },
    async commit() { events.push('commit'); },
    async rollback() {
      events.push('rollback');
      if (rollbackError) throw rollbackError;
    },
    release() { events.push('release'); },
    destroy() { events.push('destroy'); },
  };
  const gateway = createDbGateway({
    config: {
      MYSQL_HOST: '127.0.0.1',
      MYSQL_PORT: 3307,
      MYSQL_USER: 'learnloop_app',
      MYSQL_PASSWORD: 'unit-test-only',
      MYSQL_DATABASE: 'learnloop_dev',
      MYSQL_SSL_CA: caPath,
      MYSQL_TLS_SERVER_NAME: 'mysql80-2.local',
    },
    poolFactory: () => ({
      async getConnection() { return connection; },
      async end() {},
    }),
  });
  return { gateway, events, calls };
}

test('named lock and bootstrap transaction share one pinned connection and release after commit', async () => {
  const mock = createGateway();
  const result = await mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async (tx) => {
    await tx.execute('INSERT INTO users (public_id) VALUES (?)', ['synthetic']);
    return 'created';
  });

  assert.equal(result, 'created');
  assert.deepEqual(mock.events, [
    "execute:SET SESSION time_zone = '+00:00'",
    'execute:SELECT GET_LOCK(?, ?) AS acquired',
    'begin',
    'execute:INSERT INTO users (public_id) VALUES (?)',
    'commit',
    'execute:SELECT RELEASE_LOCK(?) AS released',
    'release',
  ]);
  assert.deepEqual(mock.calls[1].params, ['learnloop:bootstrap-admin:v1', 5]);
  assert.deepEqual(mock.calls[2].params, ['synthetic']);
  assert.deepEqual(mock.calls[3].params, ['learnloop:bootstrap-admin:v1']);
});

test('named lock timeout refuses before transaction or domain SQL', async () => {
  const mock = createGateway({ acquireResult: 0 });
  await assert.rejects(
    () => mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async () => assert.fail('callback must not run')),
    (error) => error.code === 'DB_ADVISORY_LOCK_UNAVAILABLE',
  );
  assert.deepEqual(mock.events, ["execute:SET SESSION time_zone = '+00:00'", 'execute:SELECT GET_LOCK(?, ?) AS acquired', 'release']);
});

test('ambiguous named lock acquisition destroys the pinned connection', async () => {
  const mock = createGateway({ acquireResult: null });
  await assert.rejects(
    () => mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async () => assert.fail('callback must not run')),
    (error) => error.code === 'DB_ADVISORY_LOCK_UNAVAILABLE',
  );
  assert.deepEqual(mock.events, ["execute:SET SESSION time_zone = '+00:00'", 'execute:SELECT GET_LOCK(?, ?) AS acquired', 'destroy']);
});

test('GET_LOCK transport failure destroys connection because ownership is uncertain', async () => {
  const mock = createGateway({ acquireError: new Error('synthetic transport failure') });
  await assert.rejects(
    () => mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async () => assert.fail('callback must not run')),
    /synthetic transport failure/,
  );
  assert.deepEqual(mock.events, ["execute:SET SESSION time_zone = '+00:00'", 'execute:SELECT GET_LOCK(?, ?) AS acquired', 'destroy']);
});

test('named lock rollback failure destroys connection and does not claim release', async () => {
  const mock = createGateway({ rollbackError: new Error('synthetic rollback failure') });
  await assert.rejects(
    () => mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async () => { throw new Error('primary failure'); }),
    /primary failure/,
  );
  assert.deepEqual(mock.events, [
    "execute:SET SESSION time_zone = '+00:00'",
    'execute:SELECT GET_LOCK(?, ?) AS acquired',
    'begin',
    'rollback',
    'destroy',
  ]);
});

test('unconfirmed named lock release destroys connection and fails closed', async () => {
  const mock = createGateway({ releaseResult: 0 });
  await assert.rejects(
    () => mock.gateway.withNamedLockTransaction('learnloop:bootstrap-admin:v1', 5, async () => 'committed'),
    (error) => error.code === 'DB_ADVISORY_LOCK_RELEASE_UNCONFIRMED' && /transaction committed.*inspect persisted state before any retry/i.test(error.message),
  );
  assert.deepEqual(mock.events, [
    "execute:SET SESSION time_zone = '+00:00'",
    'execute:SELECT GET_LOCK(?, ?) AS acquired',
    'begin',
    'commit',
    'execute:SELECT RELEASE_LOCK(?) AS released',
    'destroy',
  ]);
});

test('named lock arguments are bounded before acquiring a connection', async () => {
  const mock = createGateway();
  await assert.rejects(() => mock.gateway.withNamedLockTransaction('x'.repeat(65), 5, async () => {}), TypeError);
  await assert.rejects(() => mock.gateway.withNamedLockTransaction('valid-name', 61, async () => {}), TypeError);
  assert.deepEqual(mock.events, []);
});
