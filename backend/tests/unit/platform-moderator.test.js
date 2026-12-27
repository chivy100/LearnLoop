import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createPlatformModeratorService } from '../../src/modules/trust-governance/platform-moderator.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

function makeHarness({ actorRoles = ['platform_admin'], targetStatus = 'active', initialGrants = [], auditError = null } = {}) {
  const state = {
    users: [
      { id: 1, public_id: ACTOR, status: 'active', token_version: '4' },
      { id: 2, public_id: TARGET, status: targetStatus, token_version: '7' },
    ],
    grants: [
      ...actorRoles.map((role, index) => ({ id: index + 1, user_id: 1, role_code: role, status: 'active' })),
      ...initialGrants.map((grant, index) => ({ id: 20 + index, user_id: 2, role_code: 'platform_moderator', ...grant })),
    ],
    audit: [],
    commits: 0,
    rollbacks: 0,
  };
  const tx = {
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/gu, ' ').trim();
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1')) {
        return [[...state.users.filter((user) => String(user.id) === String(params[0]))]];
      }
      if (q.startsWith("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY role_code ASC")) {
        return [[...state.grants.filter((grant) => String(grant.user_id) === String(params[0]) && grant.status === 'active')]];
      }
      if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ?')) {
        return [[...state.users.filter((user) => user.public_id === params[0]).map(({ id, public_id }) => ({ id, public_id }))]];
      }
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) {
        const ids = params.map(String);
        return [[...state.users.filter((user) => ids.includes(String(user.id)))]];
      }
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? FOR UPDATE')) {
        return [[...state.users.filter((user) => String(user.id) === String(params[0]))]];
      }
      if (q.startsWith("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' ORDER BY id ASC FOR UPDATE")) {
        return [[...state.grants.filter((grant) => String(grant.user_id) === String(params[0]) && grant.status === 'active')]];
      }
      if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE user_id IN (')) {
        const ids = params.map(String);
        return [[...state.grants.filter((grant) => ids.includes(String(grant.user_id)))]];
      }
      if (q.startsWith("INSERT INTO platform_role_grants (user_id, role_code, status, granted_by_user_id, granted_at)")) {
        state.grants.push({ id: 100 + state.grants.length, user_id: params[0], role_code: 'platform_moderator', status: 'active' });
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith('INSERT INTO user_onboarding_progress')) {
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith('UPDATE platform_role_grants SET status =')) {
        const row = state.grants.find((grant) => String(grant.id) === String(params[1]) && grant.status === 'active');
        if (row) row.status = 'revoked';
        return [{ affectedRows: row ? 1 : 0 }, []];
      }
      if (q.startsWith('UPDATE users SET token_version = token_version + 1')) {
        const row = state.users.find((user) => String(user.id) === String(params[0]));
        if (row) row.token_version = String(BigInt(row.token_version) + 1n);
        return [{ affectedRows: row ? 1 : 0 }, []];
      }
      if (q.startsWith('SELECT g.user_id FROM platform_role_grants g JOIN users u')) return [state.grants.filter((grant) => grant.role_code === 'platform_admin' && grant.status === 'active').map((grant) => ({ user_id: grant.user_id }))];
      if (q.startsWith("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' FOR SHARE")) return [state.grants.filter((grant) => String(grant.user_id) === String(params[0]) && grant.status === 'active')];
      if (q.startsWith('SELECT om.id FROM org_memberships om')) return [[]];
      throw new Error(`Unhandled SQL: ${q}`);
    },
  };
  const dbGateway = {
    async withTransaction(callback) {
      const before = structuredClone(state);
      try {
        const value = await callback(tx);
        state.commits += 1;
        return value;
      } catch (error) {
        Object.assign(state, before);
        state.rollbacks += 1;
        throw error;
      }
    },
  };
  const auditWriter = {
    async record(event) {
      if (auditError) throw auditError;
      const { tx: _tx, ...audit } = event;
      state.audit.push(audit);
    },
  };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter, policyEvaluator: evaluateAuthorization });
  const notifier = createFakeNotifier();
  return { state, notifier, service: createPlatformModeratorService({ coordinator, notifier, verifyStepUp: async ({ password }) => password === 'correct horse' }) };
}

function actorContext(userId = 1) {
  return { userId, tokenVersion: '4' };
}

function stepUp() {
  return { stepUpPassword: 'correct horse' };
}

test('never grants directly, and revokes with audit and token-version invalidation', async () => {
  const refused = makeHarness();
  await assert.rejects(
    refused.service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Approved moderation assignment', requestId: null }),
    (error) => error.code === 'APPROVAL_REQUIRED',
  );
  assert.equal(refused.state.grants.some((grant) => grant.user_id === 2), false);

  const { state, service, notifier } = makeHarness({ initialGrants: [{ status: 'active' }] });
  const revoked = await service.revokeModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Moderation assignment ended', requestId: null });
  assert.equal(revoked.data.status, 'revoked');
  assert.equal(state.users[1].token_version, '8');
  assert.deepEqual(notifier.events(), [['PLATFORM_ROLE_REVOKED', '2']]);
  assert.equal(state.grants.some((grant) => grant.user_id === 2 && grant.status === 'active'), false);
  assert.equal(state.audit.length, 1);
});

test('denies a non-Platform Admin and does not mutate target state', async () => {
  const { state, service } = makeHarness({ actorRoles: ['platform_moderator'] });
  await assert.rejects(
    service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Approved', requestId: null }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.equal(state.grants.some((grant) => grant.user_id === 2), false);
  assert.equal(state.audit.length, 0);
});

test('denies self grant and inactive target', async () => {
  const self = makeHarness();
  await assert.rejects(
    self.service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: ACTOR, reason: 'No self elevation', requestId: null }),
    (error) => error instanceof AppError && error.code === 'SELF_ELEVATION_FORBIDDEN',
  );
  const suspended = makeHarness({ targetStatus: 'suspended' });
  await assert.rejects(
    suspended.service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'No inactive user grant', requestId: null }),
    (error) => error instanceof AppError && error.statusCode === 404,
  );
});

test('prevents duplicate grant and revoke of inactive grant', async () => {
  const { service } = makeHarness({ initialGrants: [{ status: 'active' }] });
  await assert.rejects(
    service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Duplicate', requestId: null }),
    (error) => error instanceof AppError && error.code === 'PLATFORM_ROLE_ALREADY_ACTIVE',
  );
  const noGrant = makeHarness();
  await assert.rejects(
    noGrant.service.revokeModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Already absent', requestId: null }),
    (error) => error instanceof AppError && error.code === 'PLATFORM_ROLE_NOT_ACTIVE',
  );
});

test('audit failure rolls back the revocation', async () => {
  const failure = new Error('audit unavailable');
  const { state, service } = makeHarness({ auditError: failure, initialGrants: [{ status: 'active' }] });
  await assert.rejects(
    service.revokeModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Approved', requestId: null }),
    (error) => error === failure,
  );
  assert.equal(state.grants.some((grant) => grant.user_id === 2 && grant.status === 'active'), true);
  assert.equal(state.users[1].token_version, '7');
  assert.equal(state.rollbacks, 1);
});

test('failed password step-up rejects before mutation', async () => {
  const { coordinator, state } = (() => {
    const harness = makeHarness();
    return { coordinator: harness.service, state: harness.state };
  })();
  await assert.rejects(
    coordinator.grantModerator({ stepUpPassword: 'wrong', authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Approved', requestId: null }),
    (error) => error instanceof AppError && error.code === 'STEP_UP_REQUIRED',
  );
  assert.equal(state.audit.length, 0);
});

test('blocks learner or platform_moderator from self-granting or granting others', async () => {
  for (const actorRoles of [['learner'], ['platform_moderator']]) {
    const { state, service } = makeHarness({ actorRoles });
    await assert.rejects(
      service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: ACTOR, reason: 'Attempted self grant', requestId: null }),
      (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN',
    );
    await assert.rejects(
      service.grantModerator({ ...stepUp(), authContext: actorContext(), targetUserPublicId: TARGET, reason: 'Attempted peer grant', requestId: null }),
      (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN',
    );
    assert.equal(state.audit.length, 0);
  }
});
