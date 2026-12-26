import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createPlatformOrganizationService } from '../../src/modules/trust-governance/platform-organization.service.js';

const ADMIN_PUBLIC = '11111111-1111-4111-8111-111111111111';
const TARGET_PUBLIC = '22222222-2222-4222-8222-222222222222';
const ORG1_PUBLIC = '33333333-3333-4333-8333-333333333333';
const ORG2_PUBLIC = '44444444-4444-4444-8444-444444444444';

const LOCK_RANK = Object.freeze({
  organizations: 1,
  users: 2,
  org_memberships: 3,
  membership_roles: 4,
  platform_role_grants: 5,
});

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/**
 * Deterministic InnoDB-like row-lock coordinator enforcing DAG order.
 * Pure in-memory transaction contract double (NOT MySQL concurrency verification).
 */
function createLockedDbHarness({ initialOrgs, initialUsers, initialGrants, initialMemberships = [], initialRoles = [] }) {
  const db = {
    organizations: structuredClone(initialOrgs),
    users: structuredClone(initialUsers),
    platform_role_grants: structuredClone(initialGrants),
    org_memberships: structuredClone(initialMemberships),
    membership_roles: structuredClone(initialRoles),
    audit_logs: [],
    history: [],
    participantCalls: [],
    nextMembershipId: 500,
    nextRoleId: 900,
  };
  const lockState = new Map(); // key => { holders: Map<txId, 'S'|'X'>, waiters: Array<{ txId, mode, resolve }> }
  const dagViolations = [];
  let nextTxId = 1;

  function canGrant(entry, txId, mode) {
    for (const [holderId, holderMode] of entry.holders.entries()) {
      if (holderId === txId) continue;
      if (mode === 'X' || holderMode === 'X') return false;
    }
    return true;
  }

  async function acquireLock(txCtx, table, rowId, mode) {
    const rank = LOCK_RANK[table];
    if (rank < txCtx.maxRank) {
      const violation = `LOCK-01 DAG violation in tx#${txCtx.id}: acquired ${table}(${rank}) after rank ${txCtx.maxRank}`;
      dagViolations.push(violation);
      throw new Error(violation);
    }
    txCtx.maxRank = Math.max(txCtx.maxRank, rank);
    const key = `${table}:${rowId}`;
    txCtx.lockTrace.push(`${table}:${rowId}:${mode}`);
    let entry = lockState.get(key);
    if (!entry) {
      entry = { holders: new Map(), waiters: [] };
      lockState.set(key, entry);
    }
    const existing = entry.holders.get(txCtx.id);
    if (existing === 'X' || (existing === 'S' && mode === 'S')) return;
    if (canGrant(entry, txCtx.id, mode)) {
      entry.holders.set(txCtx.id, mode);
      txCtx.heldKeys.add(key);
      return;
    }
    await new Promise((resolve) => {
      entry.waiters.push({ txId: txCtx.id, mode, resolve });
    });
    entry.holders.set(txCtx.id, mode);
    txCtx.heldKeys.add(key);
  }

  function releaseLocks(txCtx) {
    for (const key of txCtx.heldKeys) {
      const entry = lockState.get(key);
      if (!entry) continue;
      entry.holders.delete(txCtx.id);
      while (entry.waiters.length > 0 && canGrant(entry, entry.waiters[0].txId, entry.waiters[0].mode)) {
        const waiter = entry.waiters.shift();
        entry.holders.set(waiter.txId, waiter.mode);
        waiter.resolve();
      }
      if (entry.holders.size === 0 && entry.waiters.length === 0) lockState.delete(key);
    }
    txCtx.heldKeys.clear();
  }

  function makeExecutor(txCtx, staging, hooks = {}) {
    return {
      async execute(sql, params = []) {
        const q = sql.replace(/\s+/gu, ' ').trim();
        const lockMode = q.endsWith('FOR UPDATE') ? 'X' : q.endsWith('FOR SHARE') ? 'S' : null;

        if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1')) {
          return [[...staging.organizations.filter((o) => o.public_id === params[0])]];
        }
        if (q.startsWith('SELECT id, public_id FROM organizations WHERE public_id = ? LIMIT 1')) {
          return [[...staging.organizations.filter((o) => o.public_id === params[0]).map(({ id, public_id }) => ({ id, public_id }))]];
        }
        if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE id IN (')) {
          const ids = params.map(String);
          const rows = staging.organizations.filter((o) => ids.includes(String(o.id))).sort((a, b) => Number(a.id) - Number(b.id));
          if (lockMode) for (const row of rows) await acquireLock(txCtx, 'organizations', row.id, lockMode);
          return [rows.map((o) => ({ ...db.organizations.find((x) => x.id === o.id) }))];
        }
        if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE id = ?')) {
          const row = db.organizations.find((o) => String(o.id) === String(params[0]));
          if (row && lockMode) await acquireLock(txCtx, 'organizations', row.id, lockMode);
          return [row ? [{ ...row }] : []];
        }

        if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ? LIMIT 1')) {
          const row = db.users.find((u) => u.public_id === params[0]);
          return [row ? [{ id: row.id, public_id: row.public_id }] : []];
        }
        if (q.startsWith('SELECT id, public_id FROM users WHERE id = ? LIMIT 1')) {
          const row = db.users.find((u) => String(u.id) === String(params[0]));
          return [row ? [{ id: row.id, public_id: row.public_id }] : []];
        }
        if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) {
          const row = db.users.find((u) => String(u.id) === String(params[0]));
          // Note: trailing loadUserAndRoles re-reads actor row already locked in the same TX.
          if (row && lockMode && !txCtx.heldKeys.has(`users:${row.id}`)) await acquireLock(txCtx, 'users', row.id, lockMode);
          return [row ? [{ ...row }] : []];
        }
        if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) {
          const ids = params.map(String).sort((a, b) => Number(a) - Number(b));
          if (hooks.beforeLockUsers) await hooks.beforeLockUsers({ txCtx, ids });
          if (lockMode) for (const id of ids) await acquireLock(txCtx, 'users', id, lockMode);
          if (hooks.afterLockUsers) await hooks.afterLockUsers({ txCtx, ids });
          return [db.users.filter((u) => ids.includes(String(u.id))).sort((a, b) => Number(a.id) - Number(b.id)).map((u) => ({ ...u }))];
        }

        if (q.startsWith('SELECT DISTINCT om.organization_id FROM org_memberships om JOIN membership_roles mr')) {
          const userId = String(params[0]);
          const matched = db.org_memberships
            .filter((om) => String(om.user_id) === userId && om.status === 'active')
            .filter((om) => db.membership_roles.some((mr) => String(mr.org_membership_id) === String(om.id) && mr.role_code === 'org_admin' && mr.status === 'active'));
          if (lockMode) {
            // Re-entrant/shared read after users lock.
            for (const om of matched) {
              if (!txCtx.heldKeys.has(`org_memberships:${om.id}`)) {
                txCtx.lockTrace.push(`org_memberships:${om.id}:${lockMode}:drift-check`);
              }
            }
          }
          const rows = [...new Set(matched.map((om) => om.organization_id))].sort((a, b) => Number(a) - Number(b)).map((organization_id) => ({ organization_id }));
          if (!lockMode && hooks.afterResolveResources) await hooks.afterResolveResources({ txCtx, rows });
          return [rows];
        }
        if (q.startsWith('SELECT DISTINCT user_id FROM org_memberships WHERE organization_id IN (')) {
          const orgIds = params.map(String);
          const ids = [...new Set(db.org_memberships.filter((om) => orgIds.includes(String(om.organization_id)) && om.status === 'active').map((om) => om.user_id))];
          return [ids.sort((a, b) => Number(a) - Number(b)).map((user_id) => ({ user_id }))];
        }
        if (q.startsWith('SELECT id, user_id, organization_id, status FROM org_memberships WHERE organization_id IN (')) {
          const orgIds = params.map(String);
          const rows = db.org_memberships.filter((om) => orgIds.includes(String(om.organization_id)) && om.status === 'active').sort((a, b) => Number(a.id) - Number(b.id));
          if (lockMode) for (const om of rows) await acquireLock(txCtx, 'org_memberships', om.id, lockMode);
          return [rows.map((r) => ({ ...r }))];
        }
        if (q.startsWith('SELECT id, status, permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ?')) {
          const row = db.org_memberships.find((om) => String(om.organization_id) === String(params[0]) && String(om.user_id) === String(params[1]));
          if (row && lockMode) await acquireLock(txCtx, 'org_memberships', row.id, lockMode);
          return [row ? [{ ...row }] : []];
        }
        if (q.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles WHERE org_membership_id IN (')) {
          const mIds = params.map(String);
          const rows = db.membership_roles.filter((mr) => mIds.includes(String(mr.org_membership_id))).sort((a, b) => Number(a.id) - Number(b.id));
          if (lockMode) for (const mr of rows) await acquireLock(txCtx, 'membership_roles', mr.id, lockMode);
          return [rows.map((r) => ({ ...r }))];
        }
        if (q.startsWith('SELECT id, role_code, status FROM membership_roles WHERE org_membership_id = ?')) {
          const rows = db.membership_roles.filter((mr) => String(mr.org_membership_id) === String(params[0])).sort((a, b) => Number(a.id) - Number(b.id));
          if (lockMode) for (const mr of rows) await acquireLock(txCtx, 'membership_roles', mr.id, lockMode);
          return [rows.map((r) => ({ ...r }))];
        }

        if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) {
          const ids = [...new Set(db.platform_role_grants.filter((g) => g.role_code === 'platform_admin' && g.status === 'active').map((g) => g.user_id))];
          return [ids.sort((a, b) => Number(a) - Number(b)).map((user_id) => ({ user_id }))];
        }
        if (q.startsWith("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active'")) {
          const rows = db.platform_role_grants.filter((g) => String(g.user_id) === String(params[0]) && g.status === 'active');
          if (lockMode) await acquireLock(txCtx, 'platform_role_grants', params[0], lockMode);
          return [rows.map((g) => ({ role_code: g.role_code }))];
        }
        if (q.startsWith("SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code = 'platform_admin'")) {
          const rows = db.platform_role_grants.filter((g) => g.role_code === 'platform_admin');
          if (lockMode) for (const g of rows) await acquireLock(txCtx, 'platform_role_grants', g.user_id, lockMode);
          return [rows.map((g) => ({ ...g }))];
        }

        if (q.startsWith('INSERT INTO org_memberships')) {
          const id = staging.nextMembershipId++;
          staging.org_memberships.push({ id, user_id: params[0], organization_id: params[1], status: 'active', permission_version: '1' });
          return [{ insertId: id, affectedRows: 1 }, []];
        }
        if (q.startsWith('INSERT INTO membership_roles')) {
          const id = staging.nextRoleId++;
          staging.membership_roles.push({ id, org_membership_id: params[0], role_code: 'org_admin', status: 'active' });
          return [{ insertId: id, affectedRows: 1 }, []];
        }
        if (q.startsWith("UPDATE org_memberships SET status = 'revoked'")) {
          for (const om of staging.org_memberships) {
            if (String(om.user_id) === String(params[2]) && om.status === 'active') om.status = 'revoked';
          }
          return [{ affectedRows: 1 }, []];
        }
        if (q.startsWith('UPDATE membership_roles mr JOIN org_memberships om')) {
          for (const mr of staging.membership_roles) {
            const om = staging.org_memberships.find((m) => String(m.id) === String(mr.org_membership_id));
            if (om && String(om.user_id) === String(params[1]) && mr.status === 'active') mr.status = 'revoked';
          }
          return [{ affectedRows: 1 }, []];
        }
        if (q.startsWith("UPDATE platform_role_grants SET status = 'revoked'")) {
          for (const g of staging.platform_role_grants) {
            if (String(g.user_id) === String(params[1]) && g.status === 'active') g.status = 'revoked';
          }
          return [{ affectedRows: 1 }, []];
        }
        if (q.startsWith('UPDATE users SET email_normalized')) {
          const u = staging.users.find((x) => String(x.id) === String(params[2]));
          if (u) { u.status = 'disabled_pseudonymized'; u.token_version = String(BigInt(u.token_version) + 1n); }
          return [{ affectedRows: 1 }, []];
        }
        if (q.startsWith('UPDATE users SET status =')) {
          const u = staging.users.find((x) => String(x.id) === String(params[2]));
          if (u) { u.status = params[0]; u.token_version = String(BigInt(u.token_version) + 1n); }
          return [{ affectedRows: 1 }, []];
        }
        if (q.startsWith('INSERT INTO account_status_history')) {
          staging.history.push({ user_id: params[0], new_status: 'disabled_pseudonymized' });
          return [{ affectedRows: 1 }, []];
        }
        return [{ affectedRows: 1, insertId: 1 }, []];
      },
    };
  }

  function makeCoordinator({ hooks = {}, auditFailure = null } = {}) {
    let lastTrace = [];
      const dbGateway = {
        async withTransaction(callback) {
          const txCtx = { id: nextTxId++, maxRank: 0, heldKeys: new Set(), lockTrace: [] };
          const staging = structuredClone({
            organizations: db.organizations,
            users: db.users,
            platform_role_grants: db.platform_role_grants,
            org_memberships: db.org_memberships,
            membership_roles: db.membership_roles,
            history: db.history,
            nextMembershipId: db.nextMembershipId,
            nextRoleId: db.nextRoleId,
          });
          staging.audit_logs = [];
          staging.participantCalls = [];
          const tx = makeExecutor(txCtx, staging, hooks);
          tx._staging = staging;
          try {
            const result = await callback(tx);
            Object.assign(db, {
              organizations: staging.organizations,
              users: staging.users,
              platform_role_grants: staging.platform_role_grants,
              org_memberships: staging.org_memberships,
              membership_roles: staging.membership_roles,
              history: staging.history,
              nextMembershipId: staging.nextMembershipId,
              nextRoleId: staging.nextRoleId,
            });
            db.audit_logs.push(...staging.audit_logs);
            db.participantCalls.push(...staging.participantCalls);
            lastTrace = [...txCtx.lockTrace];
            return result;
          } finally {
            lastTrace = [...txCtx.lockTrace];
            releaseLocks(txCtx);
          }
        },
      };
      const coordinator = createAuthzTransactionCoordinator({
        dbGateway,
        auditWriter: {
          async record(event) {
            if (auditFailure) throw auditFailure;
            const { tx, ...clean } = event;
            tx._staging.audit_logs.push(clean);
          },
        },
        policyEvaluator: evaluateAuthorization,
        accountClosureParticipants: [{
          name: 'closure-observer',
          async execute({ tx, closure }) { tx._staging.participantCalls.push(closure); },
        }],
      });
    return { coordinator, getLastTrace: () => lastTrace };
  }

  return { db, dagViolations, makeCoordinator };
}

function baseFixtures() {
  return {
    initialOrgs: [
      { id: 40, public_id: ORG1_PUBLIC, status: 'approved' },
      { id: 41, public_id: ORG2_PUBLIC, status: 'approved' },
    ],
    initialUsers: [
      { id: 1, public_id: ADMIN_PUBLIC, status: 'active', token_version: '1', email_verified_at: new Date('2026-01-01T00:00:00Z') },
      { id: 2, public_id: TARGET_PUBLIC, status: 'active', token_version: '1', email_verified_at: new Date('2026-01-02T00:00:00Z') },
    ],
    initialGrants: [
      { id: 10, user_id: 1, role_code: 'platform_admin', status: 'active' },
    ],
  };
}

test('Interleaving A: assignOrgAdmin commits after closure resolveResources -> closure detects drift and aborts 409', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const resolveReached = deferred();
  const allowClosureLock = deferred();

  const closureCoord = harness.makeCoordinator({
    hooks: {
      async afterResolveResources() {
        resolveReached.resolve();
        await allowClosureLock.promise;
      },
    },
  });
  const assignCoord = harness.makeCoordinator();
  const lifecycle = createAccountLifecycleService({ coordinator: closureCoord.coordinator, verifyStepUp: async () => true });
  const orgService = createPlatformOrganizationService({ coordinator: assignCoord.coordinator, verifyStepUp: async () => true });

  const closurePromise = lifecycle.changeStatus({
    authContext: { userId: 1, tokenVersion: '1' },
    targetUserPublicId: TARGET_PUBLIC,
    status: 'disabled_pseudonymized',
    reason: 'Close user',
    stepUpPassword: 'pw',
  });

  await resolveReached.promise;
  const assignResult = await orgService.assignOrgAdmin({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG1_PUBLIC,
    targetUserPublicId: TARGET_PUBLIC,
    requestId: null,
    stepUpPassword: 'pw',
  });
  assert.equal(assignResult.data.roleCode, 'ORG_ADMIN');
  allowClosureLock.resolve();

  await assert.rejects(
    closurePromise,
    (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'RESOURCE_CONFLICT',
  );
  assert.deepEqual(harness.dagViolations, []);
  assert.equal(harness.db.users[1].status, 'active');
  assert.equal(harness.db.org_memberships.length, 1);
  assert.equal(harness.db.org_memberships[0].status, 'active');
  assert.equal(harness.db.membership_roles[0].status, 'active');
  assert.equal(harness.db.participantCalls.length, 0);
  assert.equal(harness.db.audit_logs.length, 1); // Only the committed assignOrgAdmin audit.
});

test('Interleaving A (selfDelete): owner self-delete aborts 409 when concurrently granted sole Org Admin', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const resolveReached = deferred();
  const allowClosureLock = deferred();

  const closureCoord = harness.makeCoordinator({
    hooks: {
      async afterResolveResources() {
        resolveReached.resolve();
        await allowClosureLock.promise;
      },
    },
  });
  const assignCoord = harness.makeCoordinator();
  const lifecycle = createAccountLifecycleService({ coordinator: closureCoord.coordinator, verifyStepUp: async () => true });
  const orgService = createPlatformOrganizationService({ coordinator: assignCoord.coordinator, verifyStepUp: async () => true });

  const selfDeletePromise = lifecycle.selfDelete({
    authContext: { userId: 2, tokenVersion: '1' },
    confirmation: true,
    currentPassword: 'pw',
  });

  await resolveReached.promise;
  await orgService.assignOrgAdmin({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG1_PUBLIC,
    targetUserPublicId: TARGET_PUBLIC,
    requestId: null,
    stepUpPassword: 'pw',
  });
  allowClosureLock.resolve();

  await assert.rejects(
    selfDeletePromise,
    (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'RESOURCE_CONFLICT',
  );
  assert.deepEqual(harness.dagViolations, []);
  assert.equal(harness.db.users[1].status, 'active');
  assert.equal(harness.db.participantCalls.length, 0);
  assert.equal(harness.db.audit_logs.length, 1);
});

test('Interleaving B: closure locks target user first -> assignOrgAdmin wakes up, sees closed user, fails closed 404', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const closureLockedTarget = deferred();
  const assignTriedLockingUsers = deferred();

  const closureCoord = harness.makeCoordinator({
    hooks: {
      async afterLockUsers({ ids }) {
        if (ids.includes('2')) {
          closureLockedTarget.resolve();
          await assignTriedLockingUsers.promise;
        }
      },
    },
  });
  const assignCoord = harness.makeCoordinator({
    hooks: {
      async beforeLockUsers() {
        assignTriedLockingUsers.resolve();
      },
    },
  });
  const lifecycle = createAccountLifecycleService({ coordinator: closureCoord.coordinator, verifyStepUp: async () => true });
  const orgService = createPlatformOrganizationService({ coordinator: assignCoord.coordinator, verifyStepUp: async () => true });

  const closurePromise = lifecycle.changeStatus({
    authContext: { userId: 1, tokenVersion: '1' },
    targetUserPublicId: TARGET_PUBLIC,
    status: 'disabled_pseudonymized',
    reason: 'Close before assign',
    stepUpPassword: 'pw',
  });
  await closureLockedTarget.promise;

  const assignPromise = orgService.assignOrgAdmin({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG1_PUBLIC,
    targetUserPublicId: TARGET_PUBLIC,
    requestId: null,
    stepUpPassword: 'pw',
  });

  const closed = await closurePromise;
  assert.equal(closed.data.status, 'disabled_pseudonymized');
  await assert.rejects(
    assignPromise,
    (error) => error instanceof AppError && error.statusCode === 404 && error.code === 'RESOURCE_NOT_FOUND',
  );
  assert.deepEqual(harness.dagViolations, []);
  assert.equal(harness.db.users[1].status, 'disabled_pseudonymized');
  assert.equal(harness.db.org_memberships.length, 0);
  assert.equal(harness.db.membership_roles.length, 0);
  assert.equal(harness.db.participantCalls.length, 1);
  assert.equal(harness.db.audit_logs.length, 1);
});

test('Interleaving B-suspend: suspend locks target first -> concurrent assignOrgAdmin sees suspended and fails 404', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const suspendLockedTarget = deferred();
  const assignQueued = deferred();

  const suspendCoord = harness.makeCoordinator({
    hooks: {
      async afterLockUsers({ ids }) {
        if (ids.includes('2')) {
          suspendLockedTarget.resolve();
          await assignQueued.promise;
        }
      },
    },
  });
  const assignCoord = harness.makeCoordinator({
    hooks: {
      async beforeLockUsers() { assignQueued.resolve(); },
    },
  });
  const lifecycle = createAccountLifecycleService({ coordinator: suspendCoord.coordinator, verifyStepUp: async () => true });
  const orgService = createPlatformOrganizationService({ coordinator: assignCoord.coordinator, verifyStepUp: async () => true });

  const suspendPromise = lifecycle.changeStatus({
    authContext: { userId: 1, tokenVersion: '1' },
    targetUserPublicId: TARGET_PUBLIC,
    status: 'suspended',
    reason: 'Suspend before assign',
    stepUpPassword: 'pw',
  });
  await suspendLockedTarget.promise;

  const assignPromise = orgService.assignOrgAdmin({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG1_PUBLIC,
    targetUserPublicId: TARGET_PUBLIC,
    requestId: null,
    stepUpPassword: 'pw',
  });

  await suspendPromise;
  await assert.rejects(
    assignPromise,
    (error) => error instanceof AppError && error.statusCode === 404,
  );
  assert.deepEqual(harness.dagViolations, []);
  assert.equal(harness.db.org_memberships.length, 0);
});

test('preserves DAG on normal assignOrgAdmin, isolates unrelated Org O2, and leaves zero partial state on audit rollback', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const okCoord = harness.makeCoordinator();
  const orgService = createPlatformOrganizationService({ coordinator: okCoord.coordinator, verifyStepUp: async () => true });

  // Normal assignment on Org O2 succeeds and strictly obeys DAG.
  const assigned = await orgService.assignOrgAdmin({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationPublicId: ORG2_PUBLIC,
    targetUserPublicId: TARGET_PUBLIC,
    requestId: null,
    stepUpPassword: 'pw',
  });
  assert.equal(assigned.data.organizationId, ORG2_PUBLIC);
  assert.deepEqual(harness.dagViolations, []);
  const trace = okCoord.getLastTrace();
  assert.ok(trace.indexOf('organizations:41:X') >= 0);
  assert.ok(trace.indexOf('users:2:S') > trace.indexOf('organizations:41:X'));
  assert.ok(trace.indexOf('platform_role_grants:1:S') > trace.indexOf('users:2:S'));

  // Audit failure on Org O1 assignment leaves zero partial membership/role rows and does not affect Org O2.
  const failingCoord = harness.makeCoordinator({ auditFailure: new Error('audit down') });
  const failingOrgService = createPlatformOrganizationService({ coordinator: failingCoord.coordinator, verifyStepUp: async () => true });
  await assert.rejects(
    failingOrgService.assignOrgAdmin({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationPublicId: ORG1_PUBLIC,
      targetUserPublicId: TARGET_PUBLIC,
      requestId: null,
      stepUpPassword: 'pw',
    }),
    /audit down/u,
  );
  assert.equal(harness.db.org_memberships.filter((m) => m.organization_id === 40).length, 0);
  assert.equal(harness.db.org_memberships.filter((m) => m.organization_id === 41).length, 1);
  assert.equal(harness.db.org_memberships[0].status, 'active');
  assert.deepEqual(harness.dagViolations, []);
});

test('a Platform Admin cannot appoint themselves as Organization Admin and nothing is written', async () => {
  const harness = createLockedDbHarness(baseFixtures());
  const { coordinator } = harness.makeCoordinator();
  const orgService = createPlatformOrganizationService({ coordinator, verifyStepUp: async () => true });
  const actorPublicId = harness.db.users[0].public_id;

  await assert.rejects(
    orgService.assignOrgAdmin({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationPublicId: ORG1_PUBLIC,
      targetUserPublicId: actorPublicId,
      requestId: null,
      stepUpPassword: 'pw',
    }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'SELF_ASSIGNMENT_FORBIDDEN',
  );
  assert.equal(harness.db.org_memberships.length, 0);
});
