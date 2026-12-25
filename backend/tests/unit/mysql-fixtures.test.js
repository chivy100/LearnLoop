import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupTsk008Fixtures, createTsk008Fixtures } from '../helpers/mysql-fixtures.js';

const RUN_ID = 'd104dc5b-c234-4e4b-bb96-00ee9f6f08dd';

test('[PURE UNIT MOCK] fixture setup is synthetic and cleanup is bounded to owned IDs', async () => {
  const setupQueries = [];
  const cleanupQueries = [];
  const insertIds = [101, 102, 201, 301, 302, 401, 402];
  let nextInsertId = 0;
  const dbGateway = {
    async withTransaction(callback) {
      return callback({
        async execute(sql, params = []) {
          setupQueries.push({ sql, params });
          if (/^INSERT INTO users\b/i.test(sql)) {
            return [{ insertId: insertIds[nextInsertId++] }, []];
          }
          if (/^INSERT INTO organizations\b/i.test(sql)) return [{ insertId: insertIds[nextInsertId++] }, []];
          if (/^INSERT INTO org_memberships\b/i.test(sql)) return [{ insertId: insertIds[nextInsertId++] }, []];
          if (/^INSERT INTO membership_roles\b/i.test(sql)) return [{ insertId: insertIds[nextInsertId++] }, []];
          if (/^SELECT CAST\(token_version AS CHAR\)/i.test(sql)) return [[{ tokenVersion: '1' }], []];
          if (/^DELETE FROM /i.test(sql)) {
            cleanupQueries.push({ sql, params });
            return [{ affectedRows: params.length }, []];
          }
          return [[], []];
        },
      });
    },
  };

  const fixture = await createTsk008Fixtures({
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    runId: RUN_ID,
  });
  assert.equal(fixture.actorUserId, 101);
  assert.equal(fixture.actorTokenVersion, '1');
  assert.equal(fixture.organizationPublicId, RUN_ID);
  assert.equal(fixture.targetEmail, 'g5-tsk008-learner-' + RUN_ID + '@example.invalid');
  assert.deepEqual(fixture.trackedIdsByTable, {
    users: [101, 102],
    organizations: [201],
    org_memberships: [301, 302],
    membership_roles: [401, 402],
  });
  assert.equal(setupQueries.filter(({ sql }) => /^INSERT INTO /i.test(sql)).length, 7);
  assert.equal(setupQueries.some(({ sql }) => /\b(TRUNCATE|DROP)\b/i.test(sql)), false);
  assert.equal(setupQueries.some(({ params }) => params.some((value) => String(value).includes('@example.invalid'))), true);
  assert.equal(setupQueries.some(({ params }) => params.some((value) => String(value).includes('Synthetic'))), true);

  await cleanupTsk008Fixtures({
    dbGateway,
    appEnv: 'test',
    nodeEnv: 'test',
    databaseName: 'learnloop_test',
    fixture,
  });
  assert.deepEqual(
    cleanupQueries.map(({ sql, params }) => ({ table: sql.match(/^DELETE FROM ([a-z_]+)/i)?.[1], params })),
    [
      { table: 'membership_roles', params: [401, 402] },
      { table: 'org_memberships', params: [301, 302] },
      { table: 'organizations', params: [201] },
      { table: 'users', params: [101, 102] },
    ],
  );
  assert.equal(cleanupQueries.every(({ sql }) => /\bWHERE\b/i.test(sql) && /\bIN\s*\(/i.test(sql)), true);
  assert.equal(cleanupQueries.some(({ sql }) => /\b(TRUNCATE|DROP)\b/i.test(sql)), false);
});

test('[PURE UNIT MOCK] fixture setup fails before gateway use outside learnloop_test', async () => {
  let calls = 0;
  const dbGateway = {
    async withTransaction() {
      calls += 1;
      throw new Error('unexpected transaction');
    },
  };

  await assert.rejects(
    () => createTsk008Fixtures({
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_dev',
      runId: RUN_ID,
    }),
    (error) => error.code === 'TEST_SCHEMA_MISMATCH',
  );
  assert.equal(calls, 0);
});

test('[PURE UNIT MOCK] cleanup rejects fixture IDs not created by this helper', async () => {
  let calls = 0;
  const dbGateway = {
    async withTransaction() {
      calls += 1;
      throw new Error('unexpected transaction');
    },
  };

  await assert.rejects(
    () => cleanupTsk008Fixtures({
      dbGateway,
      appEnv: 'test',
      nodeEnv: 'test',
      databaseName: 'learnloop_test',
      fixture: { trackedIdsByTable: { users: [42] } },
    }),
    (error) => error.code === 'UNOWNED_TSK008_FIXTURE',
  );
  assert.equal(calls, 0);
});
