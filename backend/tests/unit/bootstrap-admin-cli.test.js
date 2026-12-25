import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { BOOTSTRAP_CONFIRMATION, formatBootstrapFailure, readHiddenInput, runBootstrapAdminCli } from '../../src/cli/bootstrap-admin.js';
import { createAuthRepository } from '../../src/modules/identity/auth.repository.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';

const localEnv = Object.freeze({
  APP_ENV: 'development',
  NODE_ENV: 'development',
  MYSQL_HOST: '127.0.0.1',
  MYSQL_USER: 'learnloop_app',
  MYSQL_DATABASE: 'learnloop_dev',
});

function promptFixture({ confirmation = BOOTSTRAP_CONFIRMATION, displayName = 'Initial Platform Admin', email = 'admin@example.test', reason = 'Initial local administrator bootstrap under approved task scope.', password = 'Aster-Copper-Lantern-27!' } = {}) {
  const values = [displayName, email, reason, confirmation];
  const prompts = [];
  return {
    prompts,
    promptText: async (prompt) => {
      prompts.push(prompt);
      return values.shift();
    },
    promptSecret: async (prompt) => {
      prompts.push(prompt);
      return password;
    },
  };
}

function mockDbGateway({ existingUsers = [], activeAdmins = [], failOn = null, failLock = false } = {}) {
  const statements = [];
  const txExecutors = [];
  const state = { begins: 0, commits: 0, rollbacks: 0, closes: 0, lockName: null, lockTimeout: null, lockAcquires: 0, lockReleases: 0 };
  const gateway = {
    async withConnection() {
      throw new Error('bootstrap repository must use one transaction');
    },
    async withTransaction(callback) {
      state.begins += 1;
      const tx = {
        async execute(sql, params = []) {
          statements.push({ sql, params });
          txExecutors.push(tx);
          if (failOn && sql.includes(failOn)) throw new Error('injected unit-test database failure');
          if (sql.includes('FROM schema_migrations')) return [[{ version: '000_schema_migrations' }], []];
          if (sql.includes('FROM users WHERE email_normalized')) return [existingUsers, []];
          if (sql.includes('FROM platform_role_grants')) return [activeAdmins, []];
          if (sql.includes('INSERT INTO users')) return [{ insertId: 41 }, []];
          return [{ affectedRows: 1 }, []];
        },
      };
      try {
        const result = await callback(tx);
        state.commits += 1;
        return result;
      } catch (error) {
        state.rollbacks += 1;
        throw error;
      }
    },
    async withNamedLockTransaction(lockName, timeoutSeconds, callback) {
      state.lockName = lockName;
      state.lockTimeout = timeoutSeconds;
      if (failLock) {
        const error = new Error('mock named lock unavailable');
        error.code = 'DB_ADVISORY_LOCK_UNAVAILABLE';
        throw error;
      }
      state.lockAcquires += 1;
      try {
        return await this.withTransaction(callback);
      } finally {
        state.lockReleases += 1;
      }
    },
    async close() { state.closes += 1; },
  };
  return { gateway, statements, txExecutors, state };
}

function bootstrapInput() {
  return {
    publicId: '10000000-0000-4000-8000-000000000001',
    emailNormalized: 'admin@example.test',
    emailDisplay: 'admin@example.test',
    displayName: 'Initial Platform Admin',
    passwordHash: '$argon2id$unit-test-only',
    reason: 'Initial local administrator bootstrap under approved task scope.',
    requestId: '20000000-0000-4000-8000-000000000002',
    now: new Date('2026-12-18T00:00:00.000Z'),
  };
}

test('CLI rejects non-local environments, targets, and command-line secrets before prompting or gateway creation', async () => {
  const prompts = promptFixture();
  let gatewayCalls = 0;
  const common = {
    argv: [],
    promptText: prompts.promptText,
    promptSecret: prompts.promptSecret,
    parseConfig: () => ({ MYSQL_USER: 'learnloop_app' }),
    createGateway: () => { gatewayCalls += 1; throw new Error('should not be called'); },
    stdout: { write() {} },
  };
  await assert.rejects(() => runBootstrapAdminCli({ ...common, env: { ...localEnv, APP_ENV: 'production', NODE_ENV: 'production' } }), (error) => error.code === 'BOOTSTRAP_LOCAL_ENV_REQUIRED');
  await assert.rejects(() => runBootstrapAdminCli({ ...common, env: { ...localEnv, APP_ENV: 'unknown' } }), (error) => error.code === 'BOOTSTRAP_LOCAL_ENV_REQUIRED');
  await assert.rejects(() => runBootstrapAdminCli({ ...common, env: { ...localEnv, MYSQL_DATABASE: 'learnloop_test' } }), (error) => error.code === 'BOOTSTRAP_LOCAL_TARGET_REQUIRED');
  await assert.rejects(() => runBootstrapAdminCli({ ...common, env: localEnv, argv: ['secret-password'] }), (error) => error.code === 'BOOTSTRAP_ARGV_FORBIDDEN');
  assert.equal(prompts.prompts.length, 0);
  assert.equal(gatewayCalls, 0);
});

test('accepts only the approved application DB identity as configuration policy', async () => {
  for (const mysqlUser of [undefined, '', '   ', 'root', 'learnloop_migrator', 'other_user', 'learnloop_app@localhost', 'LEARNLOOP_APP']) {
    const prompts = promptFixture();
    let parseCalls = 0;
    let gatewayCalls = 0;
    await assert.rejects(() => runBootstrapAdminCli({
      env: { ...localEnv, MYSQL_USER: mysqlUser },
      argv: [],
      promptText: prompts.promptText,
      promptSecret: prompts.promptSecret,
      parseConfig: () => { parseCalls += 1; return { MYSQL_USER: 'learnloop_app' }; },
      createGateway: () => { gatewayCalls += 1; throw new Error('must not create a gateway'); },
      stdout: { write() {} },
    }), (error) => error.code === 'BOOTSTRAP_DB_IDENTITY_FORBIDDEN');
    assert.equal(parseCalls, 0);
    assert.equal(prompts.prompts.length, 0);
    assert.equal(gatewayCalls, 0);
  }

  let promptsStarted = false;
  let gatewayCalls = 0;
  await assert.rejects(() => runBootstrapAdminCli({
    env: { ...localEnv, MYSQL_USER: ' learnloop_app ' },
    argv: [],
    promptText: async () => { promptsStarted = true; throw new Error('identity validation passed'); },
    promptSecret: async () => 'unused',
    parseConfig: () => ({ MYSQL_USER: 'learnloop_app' }),
    createGateway: () => { gatewayCalls += 1; throw new Error('must not create a gateway'); },
    stdout: { write() {} },
  }), /identity validation passed/);
  assert.equal(promptsStarted, true);
  assert.equal(gatewayCalls, 0);
});

test('rejects a parsed connection identity that differs from the allowlisted account', async () => {
  const prompts = promptFixture();
  let gatewayCalls = 0;
  await assert.rejects(() => runBootstrapAdminCli({
    env: localEnv,
    argv: [],
    promptText: prompts.promptText,
    promptSecret: prompts.promptSecret,
    parseConfig: () => ({ MYSQL_USER: 'root' }),
    createGateway: () => { gatewayCalls += 1; throw new Error('must not create a gateway'); },
    stdout: { write() {} },
  }), (error) => error.code === 'BOOTSTRAP_DB_IDENTITY_FORBIDDEN');
  assert.equal(prompts.prompts.length, 0);
  assert.equal(gatewayCalls, 0);
});

test('preflight failure does not create a gateway or write sensitive input to output', async () => {
  const prompts = promptFixture({ confirmation: 'wrong confirmation' });
  let gatewayCalls = 0;
  let hashCalls = 0;
  let output = '';
  await assert.rejects(() => runBootstrapAdminCli({
    env: localEnv,
    argv: [],
    promptText: prompts.promptText,
    promptSecret: prompts.promptSecret,
    parseConfig: () => ({ MYSQL_USER: 'learnloop_app' }),
    hashPassword: async () => { hashCalls += 1; return 'hash'; },
    createGateway: () => { gatewayCalls += 1; throw new Error('unexpected'); },
    stdout: { write: (value) => { output += value; } },
  }), (error) => error.code === 'VALIDATION_ERROR');
  assert.equal(hashCalls, 0);
  assert.equal(gatewayCalls, 0);
  assert.equal(output.includes('Aster-Copper-Lantern-27!'), false);
});

test('invalid CLI fields and unsafe failures do not expose submitted secrets or reach the gateway', async () => {
  for (const invalid of [
    { displayName: ' ', email: 'admin@example.test' },
    { displayName: 'Initial Platform Admin', email: 'not-an-email' },
    { displayName: 'Initial Platform Admin', email: 'admin@example.test', reason: 'short reason' },
    { displayName: 'Initial Platform Admin', email: 'admin@example.test', password: 'short' },
  ]) {
    const prompts = promptFixture(invalid);
    let gatewayCalls = 0;
    await assert.rejects(() => runBootstrapAdminCli({
      env: localEnv,
      argv: [],
      promptText: prompts.promptText,
      promptSecret: prompts.promptSecret,
      parseConfig: () => ({ MYSQL_USER: 'learnloop_app' }),
      createGateway: () => { gatewayCalls += 1; throw new Error('unexpected'); },
    }));
    assert.equal(gatewayCalls, 0);
  }

  const submittedSecret = 'Aster-Copper-Lantern-27!';
  const failureOutput = formatBootstrapFailure(new Error(`driver leaked ${submittedSecret}`));
  assert.equal(failureOutput.includes(submittedSecret), false);
  assert.equal(failureOutput.includes('driver leaked'), false);
});

test('CLI hashes hidden input, calls one repository operation, and closes its lazy gateway', async () => {
  const prompts = promptFixture();
  const calls = [];
  const stdout = { value: '', write(text) { this.value += text; } };
  const gateway = { async close() { calls.push(['close']); } };
  const result = await runBootstrapAdminCli({
    env: localEnv,
    argv: [],
    promptText: prompts.promptText,
    promptSecret: prompts.promptSecret,
    parseConfig: () => ({ safe: true, MYSQL_USER: 'learnloop_app' }),
    hashPassword: async (password, context) => {
      calls.push(['hash', password, context]);
      return '$argon2id$hashed';
    },
    createGateway: ({ config }) => { calls.push(['gateway', config]); return gateway; },
    createRepository: (receivedGateway) => {
      assert.equal(receivedGateway, gateway);
      return { async bootstrapInitialPlatformAdmin(input) { calls.push(['bootstrap', input]); return { userId: 41, status: 'active' }; } };
    },
    makeUuid: (() => { let index = 0; return () => `00000000-0000-4000-8000-00000000000${++index}`; })(),
    now: () => new Date('2026-12-18T00:00:00.000Z'),
    stdout,
  });
  assert.deepEqual(result, { userId: 41, status: 'active' });
  assert.equal(calls.find(([kind]) => kind === 'bootstrap')[1].passwordHash, '$argon2id$hashed');
  assert.deepEqual(calls.slice(-1), [['close']]);
  assert.match(stdout.value, /bootstrap completed/i);
  assert.equal(stdout.value.includes('Aster-Copper-Lantern-27!'), false);
  assert.equal(JSON.stringify(calls).includes('Aster-Copper-Lantern-27!'), true); // Password exists only in memory for hashing.
});

test('hidden TTY input disables echo, supports deletion, and restores the previous terminal mode', async () => {
  const stdin = new EventEmitter();
  stdin.isTTY = true;
  stdin.isRaw = false;
  const rawModes = [];
  stdin.setRawMode = (value) => { stdin.isRaw = value; rawModes.push(value); };
  stdin.setEncoding = () => {};
  stdin.resume = () => {};
  const stdout = { value: '', write(text) { this.value += text; } };
  const pending = readHiddenInput({ prompt: 'Password: ', stdin, stdout });
  stdin.emit('data', 'secretX\u007f\n');
  assert.equal(await pending, 'secret');
  assert.deepEqual(rawModes, [true, false]);
  assert.equal(stdout.value.includes('secret'), false);
});

test('repository creates all bootstrap records on one transaction executor and commits only after audit', async () => {
  const mock = mockDbGateway();
  const repository = createAuthRepository({ dbGateway: mock.gateway, auditWriter: createAuditWriter() });
  const result = await repository.bootstrapInitialPlatformAdmin(bootstrapInput());
  assert.deepEqual(result, { userId: 41, publicId: bootstrapInput().publicId, status: 'active' });
  assert.equal(mock.state.begins, 1);
  assert.equal(mock.state.commits, 1);
  assert.equal(mock.state.rollbacks, 0);
  assert.equal(mock.txExecutors.length, 8);
  assert.ok(mock.txExecutors.every((tx) => tx === mock.txExecutors[0]));
  assert.equal(mock.state.lockName, 'learnloop:bootstrap-admin:v1');
  assert.equal(mock.state.lockTimeout, 5);
  assert.equal(mock.state.lockAcquires, 1);
  assert.equal(mock.state.lockReleases, 1);
  const sql = mock.statements.map(({ sql: statement }) => statement);
  assert.match(sql[0], /FROM users .*FOR UPDATE/s);
  assert.equal(sql.some((statement) => /schema_migrations/i.test(statement)), false);
  for (const table of ['users', 'credentials', 'platform_role_grants', 'user_onboarding_progress', 'account_status_history', 'audit_logs']) {
    assert.ok(sql.some((statement) => statement.includes(`INSERT INTO ${table}`)), `expected insert into ${table}`);
  }
  assert.ok(sql.findIndex((statement) => statement.includes('INSERT INTO audit_logs')) > sql.findIndex((statement) => statement.includes('INSERT INTO account_status_history')));
});

test('duplicate user and existing administrator are refused without record insertion', async () => {
  const duplicateUser = mockDbGateway({ existingUsers: [{ id: 8 }] });
  const duplicateRepository = createAuthRepository({ dbGateway: duplicateUser.gateway, auditWriter: createAuditWriter() });
  await assert.rejects(() => duplicateRepository.bootstrapInitialPlatformAdmin(bootstrapInput()), (error) => error.code === 'BOOTSTRAP_ACCOUNT_EXISTS');
  assert.equal(duplicateUser.state.rollbacks, 0); // Read-only domain rejection is committed by the shared transaction wrapper.
  assert.equal(duplicateUser.statements.some(({ sql }) => sql.startsWith('INSERT')), false);

  const existingAdmin = mockDbGateway({ activeAdmins: [{ id: 2 }] });
  const adminRepository = createAuthRepository({ dbGateway: existingAdmin.gateway, auditWriter: createAuditWriter() });
  await assert.rejects(() => adminRepository.bootstrapInitialPlatformAdmin(bootstrapInput()), (error) => error.code === 'BOOTSTRAP_ALREADY_COMPLETED');
  assert.equal(existingAdmin.statements.some(({ sql }) => sql.startsWith('INSERT')), false);
});

test('credential, role, history, and audit failures roll back the complete transaction', async (t) => {
  for (const failOn of ['INSERT INTO credentials', 'INSERT INTO platform_role_grants', 'INSERT INTO account_status_history', 'INSERT INTO audit_logs']) {
    await t.test(failOn, async () => {
      const mock = mockDbGateway({ failOn });
      const repository = createAuthRepository({ dbGateway: mock.gateway, auditWriter: createAuditWriter() });
      await assert.rejects(() => repository.bootstrapInitialPlatformAdmin(bootstrapInput()), /injected unit-test database failure/);
      assert.equal(mock.state.commits, 0);
      assert.equal(mock.state.rollbacks, 1);
    });
  }
});

test('fails closed before any bootstrap data access when the named lock is unavailable', async () => {
  const mock = mockDbGateway({ failLock: true });
  const repository = createAuthRepository({ dbGateway: mock.gateway, auditWriter: createAuditWriter() });
  await assert.rejects(() => repository.bootstrapInitialPlatformAdmin(bootstrapInput()), (error) => error.code === 'DB_ADVISORY_LOCK_UNAVAILABLE');
  assert.equal(mock.state.begins, 0);
  assert.equal(mock.statements.length, 0);
  assert.equal(mock.statements.some(({ sql }) => sql.startsWith('INSERT')), false);
});
