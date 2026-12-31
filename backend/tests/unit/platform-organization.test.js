import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createPlatformOrganizationService } from '../../src/modules/trust-governance/platform-organization.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';
const ORG = '33333333-3333-4333-8333-333333333333';

function makeHarness({ orgStatus = 'draft', activeVerifiedAdmins = 1, auditFailure = null } = {}) {
  const state = {
    org: { id: 40, public_id: ORG, status: orgStatus, verified_by_user_id: null, suspended_at: null, suspend_reason: null },
    users: [
      { id: 1, public_id: ACTOR, status: 'active', token_version: '3', email_verified_at: new Date('2026-01-01T00:00:00.000Z') },
      { id: 2, public_id: TARGET, status: 'active', token_version: '1', email_verified_at: new Date('2026-01-02T00:00:00.000Z') },
    ],
    roles: ['platform_admin'],
    admins: Array.from({ length: activeVerifiedAdmins }, (_, index) => ({
      id: index + 11,
      user_id: index + 2,
      status: 'active',
      user_status: 'active',
      email_verified_at: new Date('2026-01-01T00:00:00.000Z'),
    })),
    audit: [],
    membership: null,
    memberRoles: [],
    commits: 0,
    rollbacks: 0,
  };
  const tx = {
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/gu, ' ').trim();
      if (q.startsWith("SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status = 'active' AND role_code IN")) return [[]];
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1')) {
        return [[...state.users.filter((user) => String(user.id) === String(params[0]))]];
      }
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1 FOR SHARE')) {
        return [[...state.users.filter((user) => String(user.id) === String(params[0]))]];
      }
      if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status =')) {
        return [[...state.roles.map((role_code) => ({ role_code }))]];
      }
      if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE public_id = ? LIMIT 1')) {
        return [[...(state.org.public_id === params[0] ? [state.org] : [])]];
      }
      if (q.startsWith('SELECT id, public_id FROM organizations WHERE public_id = ? LIMIT 1')) {
        return [[...(state.org.public_id === params[0] ? [{ id: state.org.id, public_id: state.org.public_id }] : [])]];
      }
      if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ? LIMIT 1')) {
        const user = state.users.find((row) => row.public_id === params[0]);
        return [[...(user ? [{ id: user.id, public_id: user.public_id }] : [])]];
      }
      if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR UPDATE')) {
        return [[...(String(state.org.id) === String(params[0]) && state.org.public_id === params[1] ? [state.org] : [])]];
      }
      if (q.startsWith('SELECT id, public_id, status FROM organizations WHERE id = ? FOR UPDATE')) {
        return [[state.org]];
      }
      if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) {
        const ids = params.map(String);
        return [[...state.users.filter((user) => ids.includes(String(user.id)))]];
      }
      if (q.startsWith('SELECT id, status, permission_version FROM org_memberships WHERE organization_id = ? AND user_id = ? FOR UPDATE')) {
        return [[...(state.membership && String(state.membership.organization_id) === String(params[0]) && String(state.membership.user_id) === String(params[1]) ? [state.membership] : [])]];
      }
      if (q.startsWith('SELECT id, role_code, status FROM membership_roles WHERE org_membership_id = ? ORDER BY id ASC FOR UPDATE')) {
        return [[...state.memberRoles.filter((row) => String(row.org_membership_id) === String(params[0]))]];
      }
      if (q.startsWith('INSERT INTO org_memberships (user_id, organization_id, status, assigned_by_user_id)')) {
        state.membership = { id: 70, user_id: params[0], organization_id: params[1], status: 'active', permission_version: '1' };
        return [{ insertId: 70 }, []];
      }
      if (q.startsWith('INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id)')) {
        state.memberRoles.push({ id: 80, org_membership_id: params[0], role_code: 'org_admin', status: 'active' });
        return [{ insertId: 80 }, []];
      }
      if (q.startsWith('SELECT id, user_id FROM org_memberships WHERE organization_id = ? AND status =')) {
        return [[...state.admins.map(({ id, user_id }) => ({ id, user_id }))]];
      }
      if (q.startsWith('SELECT id, status, email_verified_at FROM users WHERE id IN (')) {
        const ids = params.map(String);
        return [[...state.admins.filter((row) => ids.includes(String(row.user_id))).map((row) => ({ id: row.user_id, status: row.user_status, email_verified_at: row.email_verified_at }))]];
      }
      if (q.startsWith('SELECT id, user_id, status FROM org_memberships WHERE organization_id = ? AND status =')) {
        return [[...state.admins.map(({ id, user_id, status }) => ({ id, user_id, status }))]];
      }
      if (q.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles WHERE org_membership_id IN (')) {
        const ids = params.map(String);
        return [[...state.admins.filter((row) => ids.includes(String(row.id))).map((row) => ({ id: row.id + 10, org_membership_id: row.id, role_code: 'org_admin', status: 'active' }))]];
      }
      if (q.startsWith("UPDATE organizations SET status = 'approved'")) {
        state.org.status = 'approved';
        state.org.verified_by_user_id = params[0];
        state.org.suspended_at = null;
        state.org.suspend_reason = null;
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith('INSERT INTO user_onboarding_progress')) {
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith("UPDATE organizations SET status = 'suspended'")) {
        state.org.status = 'suspended';
        state.org.suspend_reason = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith("SELECT id FROM org_memberships WHERE organization_id = ? AND user_id = ? AND status = 'active' FOR SHARE")) return [[]];
      throw new Error(`Unhandled SQL: ${q}`);
    },
  };
  const dbGateway = {
    async withTransaction(callback) {
      const before = structuredClone(state);
      try {
        const result = await callback(tx);
        state.commits += 1;
        return result;
      } catch (error) {
        Object.assign(state, before);
        state.rollbacks += 1;
        throw error;
      }
    },
  };
  const auditWriter = {
    async record(event) {
      if (auditFailure) throw auditFailure;
      const { tx: _tx, ...clean } = event;
      state.audit.push(clean);
    },
  };
  const coordinator = createAuthzTransactionCoordinator({ dbGateway, auditWriter, policyEvaluator: evaluateAuthorization });
  const notifier = createFakeNotifier();
  const service = createPlatformOrganizationService({
    coordinator,
    notifier,
    verifyStepUp: async ({ password }) => password === 'correct horse',
  });
  return { state, service, notifier };
}

const input = (overrides = {}) => ({
  authContext: { userId: 1, tokenVersion: '3' },
  organizationPublicId: ORG,
  status: 'approved',
  reason: 'Verified organization and admin assignment',
  requestId: null,
  stepUpPassword: 'correct horse',
  ...overrides,
});

const assignmentInput = (overrides = {}) => ({
  authContext: { userId: 1, tokenVersion: '3' },
  organizationPublicId: ORG,
  targetUserPublicId: TARGET,
  requestId: null,
  stepUpPassword: 'correct horse',
  ...overrides,
});

test('approves an organization only when an active verified Org Admin exists and audits atomically', async () => {
  const { state, service } = makeHarness({ activeVerifiedAdmins: 1 });
  const result = await service.setStatus(input());
  assert.equal(result.data.status, 'approved');
  assert.equal(state.org.status, 'approved');
  assert.equal(state.org.verified_by_user_id, 1);
  assert.equal(state.audit.length, 1);
});

test('rejects approval without an active verified Org Admin', async () => {
  const { state, service } = makeHarness({ activeVerifiedAdmins: 0 });
  await assert.rejects(
    service.setStatus(input()),
    (error) => error instanceof AppError && error.code === 'ORG_ADMIN_REQUIRED',
  );
  assert.equal(state.org.status, 'draft');
  assert.equal(state.audit.length, 0);
  assert.equal(state.rollbacks, 1);
});

test('rejects an invalid organization transition', async () => {
  const { state, service } = makeHarness({ orgStatus: 'draft' });
  await assert.rejects(
    service.setStatus(input({ status: 'suspended' })),
    (error) => error instanceof AppError && error.code === 'INVALID_STATE_TRANSITION',
  );
  assert.equal(state.org.status, 'draft');
});

test('audit failure rolls back organization approval', async () => {
  const failure = new Error('audit unavailable');
  const { state, service } = makeHarness({ auditFailure: failure });
  await assert.rejects(service.setStatus(input()), (error) => error === failure);
  assert.equal(state.org.status, 'draft');
  assert.equal(state.org.verified_by_user_id, null);
  assert.equal(state.rollbacks, 1);
});

test('rejects failed step-up before mutation', async () => {
  const { state, service } = makeHarness();
  await assert.rejects(
    service.setStatus(input({ stepUpPassword: 'wrong' })),
    (error) => error instanceof AppError && error.code === 'STEP_UP_REQUIRED',
  );
  assert.equal(state.org.status, 'draft');
});

test('assigns an eligible verified Org Admin in the locked organization transaction', async () => {
  const { state, service, notifier } = makeHarness();
  const result = await service.assignOrgAdmin(assignmentInput());
  assert.equal(result.data.roleCode, 'ORG_ADMIN');
  assert.equal(state.membership.status, 'active');
  assert.equal(state.memberRoles[0].role_code, 'org_admin');
  assert.equal(state.audit.length, 1);
  assert.equal(state.audit[0].organizationId, state.org.id, 'the entry names the organization although the act has no organization scope');
  assert.deepEqual(notifier.sent.map(({ event, userIds, params }) => ({ event, userIds, params })), [{ event: 'ORG_MEMBER_ADDED', userIds: ['2'], params: { roles: ['org_admin'] } }]);
});

test('does not assign Org Admin to a non-active or unverified account', async () => {
  const { state, service } = makeHarness();
  state.users[1].email_verified_at = null;
  await assert.rejects(
    service.assignOrgAdmin(assignmentInput()),
    (error) => error instanceof AppError && error.statusCode === 404,
  );
  assert.equal(state.membership, null);
  assert.equal(state.memberRoles.length, 0);
});

test('creates draft org with audit and blocks non-Platform Admin', async () => {
  const { state, service } = makeHarness();
  const tx = {
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/gu, ' ').trim();
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ? LIMIT 1')) return [[state.users[0]]];
      if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status =')) return [[...state.roles.map((role_code) => ({ role_code }))]];
      if (q.startsWith('SELECT id FROM organizations WHERE name = ?')) return [params[0] === 'Taken Name' ? [{ id: 7 }] : []];
      if (q.startsWith('INSERT INTO organizations')) return [{ insertId: 55 }, []];
      throw new Error(`Unhandled SQL: ${q}`);
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { async withTransaction(cb) { return cb(tx); } },
    auditWriter: { async record(e) { state.audit.push(e); } },
    policyEvaluator: evaluateAuthorization,
  });
  const orgService = createPlatformOrganizationService({ coordinator, verifyStepUp: async () => true });
  const created = await orgService.createDraft({ authContext: { userId: 1, tokenVersion: '3' }, name: 'Academy Beta', requestId: null, stepUpPassword: 'correct horse' });
  assert.equal(created.statusCode, 201);
  assert.equal(created.data.status, 'draft');
  assert.equal(created.data.name, 'Academy Beta');
  assert.equal(state.audit.length, 1);

  // A name already in use is refused until the administrator says to use it anyway.
  const sameName = { authContext: { userId: 1, tokenVersion: '3' }, name: 'Taken Name', requestId: null, stepUpPassword: 'correct horse' };
  await assert.rejects(orgService.createDraft(sameName), (error) => error.statusCode === 409 && error.code === 'ORG_NAME_IN_USE');
  assert.equal(state.audit.length, 1);
  assert.equal((await orgService.createDraft({ ...sameName, allowDuplicateName: true })).statusCode, 201);
  state.audit.length = 1;

  state.roles = ['learner'];
  await assert.rejects(
    orgService.createDraft({ authContext: { userId: 1, tokenVersion: '3' }, name: 'Blocked Org', requestId: null, stepUpPassword: 'correct horse' }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.equal(state.audit.length, 1);
  assert.equal(typeof service.createDraft, 'function');
});

test('supports approved -> suspended -> approved with Q1 invariant and rejects duplicate approval', async () => {
  const { state, service } = makeHarness({ orgStatus: 'approved', activeVerifiedAdmins: 1 });
  const suspended = await service.setStatus(input({ status: 'suspended', reason: 'Temporary review' }));
  assert.equal(suspended.data.status, 'suspended');
  assert.equal(state.org.status, 'suspended');

  state.admins = [];
  await assert.rejects(
    service.setStatus(input({ status: 'approved', reason: 'Reactivate without admin' })),
    (error) => error instanceof AppError && error.code === 'ORG_ADMIN_REQUIRED',
  );

  state.admins = [{ id: 11, user_id: 2, status: 'active', user_status: 'active', email_verified_at: new Date('2026-01-01T00:00:00.000Z') }];
  const reapproved = await service.setStatus(input({ status: 'approved', reason: 'Admin confirmed' }));
  assert.equal(reapproved.data.status, 'approved');
  const auditCount = state.audit.length;
  await assert.rejects(
    service.setStatus(input({ status: 'approved', reason: 'Duplicate approve' })),
    (error) => error instanceof AppError && error.code === 'INVALID_STATE_TRANSITION',
  );
  assert.equal(state.audit.length, auditCount);
});

test('suspended org denies both reads and writes while Personal Workspace remains allowed', () => {
  const user = { id: '2', status: 'active', tokenVersion: '1', platformRoles: ['learner'] };
  const suspendedScope = {
    requestedOrgId: '40',
    organization: { id: '40', status: 'suspended' },
    membership: { organizationId: '40', userId: '2', status: 'active', permissionVersion: '1', roles: ['learner'] },
  };
  assert.throws(
    () => evaluateAuthorization({ user, expectedTokenVersion: '1', orgScope: suspendedScope, isMutation: false }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'ORG_SUSPENDED',
  );
  assert.throws(
    () => evaluateAuthorization({ user, expectedTokenVersion: '1', orgScope: suspendedScope, isMutation: true }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'ORG_SUSPENDED',
  );
  assert.deepEqual(
    evaluateAuthorization({ user, expectedTokenVersion: '1', orgScope: null, isMutation: true }),
    { allowed: true },
  );
});
