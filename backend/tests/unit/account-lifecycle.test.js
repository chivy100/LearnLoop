import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthService } from '../../src/modules/identity/auth.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { confirmClosure, withClosureRequest } from '../helpers/closure-request.js';

const USER = '11111111-1111-4111-8111-111111111111';
const TARGET = '44444444-4444-4444-8444-444444444444';

function makeHarness({ status = 'active', platformAdmin = false, orgAdmin = false, passwordOk = true, auditFailure = null, participantFailure = null } = {}) {
  const state = { user: { id: 1, public_id: USER, status, token_version: '4', email_verified_at: new Date('2026-01-01T00:00:00Z') }, statements: [], audit: [], commits: 0, rollbacks: 0, participantCalls: 0 };
  const tx = { async execute(sql, params = []) {
    const q = sql.replace(/\s+/gu, ' ').trim();
    state.statements.push([q, params]);
    if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) return [[state.user]];
    if (q.startsWith('SELECT id, public_id FROM users WHERE id = ?')) return [[{ id: state.user.id, public_id: state.user.public_id }]];
    if (q.startsWith('SELECT DISTINCT om.organization_id FROM org_memberships')) return [[...(orgAdmin ? [{ organization_id: 41 }] : [])]];
    if (q.startsWith('SELECT DISTINCT user_id FROM org_memberships')) return [[{ user_id: 1 }]];
    if (q.startsWith('SELECT id, public_id, status, name FROM organizations WHERE id IN (')) return [[{ id: 41, public_id: '33333333-3333-4333-8333-333333333333', status: 'approved', name: 'Trung tâm A' }]];
    if (q.startsWith('SELECT id, user_id, organization_id, status FROM org_memberships')) return [[...(orgAdmin ? [{ id: 51, user_id: 1, organization_id: 41, status: 'active' }] : [])]];
    if (q.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles')) return [[...(orgAdmin ? [{ id: 61, org_membership_id: 51, role_code: 'org_admin', status: 'active' }] : [])]];
    if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) return [[...(platformAdmin ? [{ user_id: 1 }] : [])]];
    if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) return [[state.user]];
    if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code')) return [[...(platformAdmin ? [{ id: 2, user_id: 1, role_code: 'platform_admin', status: 'active' }] : [])]];
    if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status')) return [[...(platformAdmin ? [{ role_code: 'platform_admin' }] : [])]];
    if (q.startsWith('SELECT password_hash FROM credentials')) return [[{ password_hash: 'mock-hash' }]];
    if (q.startsWith('UPDATE users SET email_normalized')) { state.user.status = 'disabled_pseudonymized'; return [{ affectedRows: 1 }, []]; }
    if (q.startsWith('UPDATE users SET status =')) { state.user.status = params[0]; return [{ affectedRows: 1 }, []]; }
    return [{ affectedRows: 1, insertId: 99 }, []];
  } };
  const dbGateway = { async withTransaction(callback) { const previous = structuredClone(state); try { const result = await callback(tx); state.commits += 1; return result; } catch (error) { state.user = previous.user; state.statements = previous.statements; state.rollbacks += 1; throw error; } } };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter: { async record(event) { if (auditFailure) throw auditFailure; const { tx: _tx, ...clean } = event; state.audit.push(clean); } },
    policyEvaluator: evaluateAuthorization,
    accountClosureParticipants: [{ name: 'account-close-observer', async execute({ tx: participantTx, closure }) { assert.equal(participantTx, tx); state.participantCalls += 1; assert.equal(closure.userId, '1'); if (participantFailure) throw participantFailure; } }],
  });
  const service = createAccountLifecycleService({ coordinator, verifyStepUp: async () => passwordOk });
  return { state, service };
}

const authContext = { userId: 1, tokenVersion: '4' };

test('self deletion closes immediately in the coordinator transaction and redacts personal records', async () => {
  const { state, service } = makeHarness();
  const result = await service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password', requestId: '22222222-2222-4222-8222-222222222222' });
  assert.deepEqual(result.data, { status: 'disabled_pseudonymized' });
  assert.equal(state.user.status, 'disabled_pseudonymized');
  assert.equal(state.commits, 1);
  assert.equal(state.participantCalls, 1);
  assert.equal(state.audit.length, 1);
  assert.ok(state.statements.some(([sql]) => sql.includes('DELETE FROM credentials')));
  assert.ok(state.statements.some(([sql]) => sql.includes('evidence_url_snapshot = NULL')));
  assert.ok(state.statements.some(([sql]) => sql.includes('DELETE FROM auth_sessions')));
  const sessionStatusIndex = state.statements.findIndex(([sql]) => sql.includes("SET status = 'revoked'") && sql.includes('auth_sessions'));
  const pointerClearIndex = state.statements.findIndex(([sql]) => sql.includes('SET replaced_by_session_id = NULL'));
  const sessionDeleteIndex = state.statements.findIndex(([sql]) => sql.includes('DELETE FROM auth_sessions'));
  assert.ok(sessionStatusIndex >= 0 && sessionStatusIndex < pointerClearIndex && pointerClearIndex < sessionDeleteIndex);
  assert.ok(!JSON.stringify(state.audit).includes('correct password'));
});

test('rejects missing confirmation and failed password before closure statements', async () => {
  const missing = makeHarness();
  await assert.rejects(missing.service.selfDelete({ authContext, confirmation: false, currentPassword: 'correct password' }), (error) => error instanceof AppError && error.statusCode === 422);
  const wrongPassword = makeHarness({ passwordOk: false });
  await assert.rejects(wrongPassword.service.selfDelete({ authContext, confirmation: true, currentPassword: 'wrong password' }), (error) => error instanceof AppError && error.code === 'STEP_UP_REQUIRED');
  assert.equal(wrongPassword.state.statements.some(([sql]) => sql.startsWith('UPDATE users SET email_normalized')), false);
});

test('preserves the final active Platform Admin and rolls back audit/participant failures', async () => {
  const lastAdmin = makeHarness({ platformAdmin: true });
  await assert.rejects(lastAdmin.service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }), (error) => error instanceof AppError && error.code === 'LAST_ADMIN_PROTECTED');
  assert.equal(lastAdmin.state.user.status, 'active');
  const lastOrgAdmin = makeHarness({ orgAdmin: true });
  await assert.rejects(lastOrgAdmin.service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }), (error) => error instanceof AppError && error.code === 'LAST_ADMIN_PROTECTED');
  assert.equal(lastOrgAdmin.state.user.status, 'active');
  await assert.rejects(lastOrgAdmin.service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }), (error) => {
    assert.deepEqual(error.details.map((item) => item.message), ['Trung tâm A'], 'the refusal names the organization');
    return true;
  });
  const failure = new Error('participant failed');
  const participantFailed = makeHarness({ participantFailure: failure });
  await assert.rejects(participantFailed.service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }), (error) => error === failure);
  assert.equal(participantFailed.state.user.status, 'active');
  assert.equal(participantFailed.state.rollbacks, 1);
  const auditFailure = new Error('audit failed');
  const auditFailed = makeHarness({ auditFailure });
  await assert.rejects(auditFailed.service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }), (error) => error === auditFailure);
  assert.equal(auditFailed.state.user.status, 'active');
  assert.equal(auditFailed.state.rollbacks, 1);
});

function makeAdminTargetHarness({ targetStatus = 'active', targetOrgAdmin = false, auditFailure = null, participantFailure = null, closureRequest = {} } = {}) {
  const state = {
    users: [
      { id: 1, public_id: USER, status: 'active', token_version: '4', email_verified_at: new Date('2026-01-01T00:00:00Z') },
      { id: 2, public_id: TARGET, status: targetStatus, token_version: '8', email_verified_at: new Date('2026-01-02T00:00:00Z') },
    ],
    statements: [], audit: [], participantClosures: [], commits: 0, rollbacks: 0,
  };
  const activePlatformAdminIds = [1];
  const tx = { async execute(sql, params = []) {
    const q = sql.replace(/\s+/gu, ' ').trim();
    state.statements.push([q, params]);
    if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) {
      return [[state.users.find((user) => String(user.id) === String(params[0]))].filter(Boolean)];
    }
    if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status')) {
      return [[...(String(params[0]) === '1' ? [{ role_code: 'platform_admin' }] : [])]];
    }
    if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ?')) {
      const user = state.users.find((item) => item.public_id === params[0]);
      return [[...(user ? [{ id: user.id, public_id: user.public_id }] : [])]];
    }
    if (q.startsWith('SELECT DISTINCT om.organization_id FROM org_memberships')) {
      return [[...(targetOrgAdmin ? [{ organization_id: 41 }] : [])]];
    }
    if (q.startsWith('SELECT id, public_id, status, name FROM organizations WHERE id IN (')) return [[{ id: 41, status: 'approved', name: 'Trung tâm A' }]];
    if (q.startsWith('SELECT DISTINCT user_id FROM org_memberships')) return [[{ user_id: 1 }, { user_id: 2 }]];
    if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) return [[...activePlatformAdminIds.map((user_id) => ({ user_id }))]];
    if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) {
      const ids = new Set(params.map(String));
      return [[...state.users.filter((user) => ids.has(String(user.id)))]];
    }
    if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code')) {
      return [[{ id: 10, user_id: 1, role_code: 'platform_admin', status: 'active' }]];
    }
    if (q.startsWith('SELECT id, user_id, organization_id, status FROM org_memberships')) {
      return [[...(targetOrgAdmin ? [{ id: 51, user_id: 2, organization_id: 41, status: 'active' }] : [])]];
    }
    if (q.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles')) {
      return [[...(targetOrgAdmin ? [{ id: 61, org_membership_id: 51, role_code: 'org_admin', status: 'active' }] : [])]];
    }
    if (q.startsWith('SELECT password_hash FROM credentials')) return [[{ password_hash: 'mock-hash' }]];
    if (q.startsWith('UPDATE users SET email_normalized')) {
      state.users[1].status = 'disabled_pseudonymized';
      state.users[1].token_version = '9';
      return [{ affectedRows: 1 }, []];
    }
    if (q.startsWith('UPDATE users SET status =')) {
      state.users[1].status = params[0];
      state.users[1].token_version = '9';
      return [{ affectedRows: 1 }, []];
    }
    return [{ affectedRows: 1, insertId: 99 }, []];
  } };
  tx.execute = withClosureRequest(tx.execute, { targetUserId: 2, ...closureRequest });
  const dbGateway = { async withTransaction(callback) {
    const previous = structuredClone(state);
    try {
      const result = await callback(tx);
      state.commits += 1;
      return result;
    } catch (error) {
      Object.assign(state, previous);
      state.rollbacks += 1;
      throw error;
    }
  } };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter: { async record(event) {
      if (auditFailure) throw auditFailure;
      const { tx: _tx, ...clean } = event;
      state.audit.push(clean);
    } },
    policyEvaluator: evaluateAuthorization,
    accountClosureParticipants: [{
      name: 'community-closure-observer',
      async execute({ tx: participantTx, closure }) {
        assert.equal(participantTx, tx);
        state.participantClosures.push(closure);
        if (participantFailure) throw participantFailure;
      },
    }],
  });
  const service = createAccountLifecycleService({ coordinator, verifyStepUp: async () => true });
  return { state, service };
}

test('uses the real lifecycle service to suspend an admin-target account and revoke sessions', async () => {
  const { state, service } = makeAdminTargetHarness();
  const result = await service.changeStatus({
    authContext: { userId: 1, tokenVersion: '4' }, targetUserPublicId: TARGET,
    status: 'suspended', reason: 'Security review', stepUpPassword: 'test-only-password',
  });
  assert.equal(result.data.status, 'suspended');
  assert.equal(state.users[1].status, 'suspended');
  assert.equal(state.users[1].token_version, '9');
  assert.ok(state.statements.some(([sql]) => sql.includes("revoke_reason = 'account_status_change'")));
  assert.ok(state.statements.some(([sql]) => sql.startsWith('INSERT INTO account_status_history')));
  assert.equal(state.audit.length, 1);
  assert.equal(state.commits, 1);
  assert.deepEqual(state.participantClosures, []);
});

test('invokes closure participant only for final target closure and rolls back on participant/audit failure', async () => {
  const success = makeAdminTargetHarness();
  const result = await confirmClosure(success.service, { userId: 1, tokenVersion: '4' });
  assert.equal(result.data.status, 'approved');
  assert.equal(success.state.users[1].status, 'disabled_pseudonymized');
  assert.equal(success.state.participantClosures.length, 1);
  assert.match(success.state.participantClosures[0].eventId, /^[0-9a-f-]{36}$/iu);
  assert.equal(success.state.participantClosures[0].userId, '2');
  assert.equal(success.state.participantClosures[0].source, 'platform_admin');
  assert.equal(success.state.audit.length, 1);
  assert.equal(success.state.commits, 1);

  for (const failureOptions of [{ participantFailure: new Error('participant unavailable') }, { auditFailure: new Error('audit unavailable') }]) {
    const { state, service } = makeAdminTargetHarness(failureOptions);
    await assert.rejects(confirmClosure(service, { userId: 1, tokenVersion: '4' }), (error) => error === failureOptions.participantFailure || error === failureOptions.auditFailure);
    assert.equal(state.users[1].status, 'active');
    assert.equal(state.rollbacks, 1);
    assert.equal(state.commits, 0);
  }
});

test('rejects a duplicate account-state transition without replaying final side effects', async () => {
  const { state, service } = makeAdminTargetHarness();
  const input = {
    authContext: { userId: 1, tokenVersion: '4' }, targetUserPublicId: TARGET,
    status: 'suspended', reason: 'Security review', stepUpPassword: 'test-only-password',
  };
  await service.changeStatus(input);
  const mutationCount = state.statements.filter(([sql]) => /^(UPDATE|INSERT|DELETE)\b/iu.test(sql)).length;
  await assert.rejects(service.changeStatus(input), (error) => error instanceof AppError && error.code === 'INVALID_STATE_TRANSITION');
  assert.equal(state.users[1].status, 'suspended');
  assert.equal(state.audit.length, 1);
  assert.equal(state.participantClosures.length, 0);
  assert.equal(state.statements.filter(([sql]) => /^(UPDATE|INSERT|DELETE)\b/iu.test(sql)).length, mutationCount);
});

test('blocks closure of the last active Org Admin before mutation', async () => {
  const { state, service } = makeAdminTargetHarness({ targetOrgAdmin: true });
  await assert.rejects(confirmClosure(service, { userId: 1, tokenVersion: '4' }), (error) => error instanceof AppError && error.code === 'LAST_ORG_ADMIN_PROTECTED' && error.details[0].message === 'Trung tâm A');
  assert.equal(state.users[1].status, 'active');
  assert.equal(state.statements.some(([sql]) => sql.startsWith('UPDATE users SET email_normalized')), false);
  assert.equal(state.participantClosures.length, 0);
  assert.equal(state.rollbacks, 1);
});

test('closure satisfies snapshot redaction, deletes skill_check_attempts before user_skills, revokes membership_roles, and preserves community tables', async () => {
  const { state, service } = makeHarness();
  await service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password', requestId: '22222222-2222-4222-8222-222222222222' });

  const deleteAttemptsIdx = state.statements.findIndex(([sql]) => sql.startsWith('DELETE FROM skill_check_attempts WHERE owner_user_id = ?'));
  const deleteSkillsIdx = state.statements.findIndex(([sql]) => sql.startsWith('DELETE FROM user_skills WHERE owner_user_id = ?'));
  assert.ok(deleteAttemptsIdx >= 0 && deleteSkillsIdx > deleteAttemptsIdx, 'skill_check_attempts must be deleted before user_skills (FK RESTRICT)');
  assert.ok(state.statements[deleteSkillsIdx][0].includes('skill_check_attempts'), 'user_skills delete guards against remaining skill_check_attempts');

  const snapshotRedactIdx = state.statements.findIndex(([sql]) => sql.includes('UPDATE skill_evidence_reviews SET evidence_url_snapshot = NULL') && sql.includes('snapshot_redacted_at = UTC_TIMESTAMP(3)'));
  assert.ok(snapshotRedactIdx >= 0, 'redacts evidence_url_snapshot immediately');
  assert.equal(state.statements.some(([sql]) => sql.startsWith('DELETE FROM skill_evidence_reviews')), false, 'review history must not be hard-deleted');

  const revokeOrgMembershipsIdx = state.statements.findIndex(([sql]) => sql.startsWith("UPDATE org_memberships SET status = 'revoked'"));
  const revokeMembershipRolesIdx = state.statements.findIndex(([sql]) => sql.startsWith('UPDATE membership_roles mr JOIN org_memberships om'));
  assert.ok(revokeOrgMembershipsIdx >= 0 && revokeMembershipRolesIdx > revokeOrgMembershipsIdx, 'membership_roles must be revoked alongside org_memberships');

  assert.ok(state.statements.some(([sql]) => sql.includes("display_name = '[Deleted User]'")));
  for (const preservedTable of ['community_posts', 'post_comments', 'content_reports', 'moderation_actions']) {
    assert.equal(
      state.statements.some(([sql]) => /^(UPDATE|DELETE)\b/iu.test(sql) && sql.includes(preservedTable)),
      false,
      `preservation boundary: Identity closure must not mutate ${preservedTable}`,
    );
  }
});

test('duplicate selfDelete after closure fails closed without extra mutations, participants, or audit', async () => {
  const { state, service } = makeHarness();
  await service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' });
  const mutationCount = state.statements.filter(([sql]) => /^(UPDATE|INSERT|DELETE)\b/iu.test(sql)).length;
  await assert.rejects(
    service.selfDelete({ authContext, confirmation: true, currentPassword: 'correct password' }),
    (error) => error instanceof AppError && error.code === 'SESSION_REVOKED',
  );
  assert.equal(state.participantCalls, 1);
  assert.equal(state.audit.length, 1);
  assert.equal(state.statements.filter(([sql]) => /^(UPDATE|INSERT|DELETE)\b/iu.test(sql)).length, mutationCount);
});

test('reactivates suspended account without invoking closure participants and blocks non-Platform Admin', async () => {
  const reactivate = makeAdminTargetHarness({ targetStatus: 'suspended' });
  const result = await reactivate.service.changeStatus({
    authContext: { userId: 1, tokenVersion: '4' }, targetUserPublicId: TARGET,
    status: 'active', reason: 'Issue resolved', stepUpPassword: 'test-only-password',
  });
  assert.equal(result.data.status, 'active');
  assert.equal(reactivate.state.users[1].status, 'active');
  assert.equal(reactivate.state.participantClosures.length, 0);
  assert.ok(reactivate.state.statements.some(([sql]) => sql.startsWith('INSERT INTO account_status_history')));
  assert.equal(reactivate.state.audit.length, 1);

  const nonAdmin = makeHarness({ platformAdmin: false });
  await assert.rejects(
    nonAdmin.service.changeStatus({
      authContext: { userId: 1, tokenVersion: '4' }, targetUserPublicId: TARGET,
      status: 'suspended', reason: 'Unauthorized attempt', stepUpPassword: 'correct password',
    }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.equal(nonAdmin.state.audit.length, 0);
});

test('allows closing one of two active verified Org Admins or Platform Admins', async () => {
  const state = {
    users: [
      { id: 1, public_id: USER, status: 'active', token_version: '4', email_verified_at: new Date('2026-01-01T00:00:00Z') },
      { id: 2, public_id: TARGET, status: 'active', token_version: '8', email_verified_at: new Date('2026-01-02T00:00:00Z') },
    ],
    statements: [], audit: [], participantClosures: [], commits: 0, rollbacks: 0, targetIsPlatformAdmin: true,
  };
  const tx = { async execute(sql, params = []) {
    const q = sql.replace(/\s+/gu, ' ').trim();
    state.statements.push([q, params]);
    if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) return [[state.users.find((u) => String(u.id) === String(params[0]))]];
    if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status')) return [[{ role_code: 'platform_admin' }]];
    if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ?')) return [[{ id: 2, public_id: TARGET }]];
    if (q.startsWith('SELECT DISTINCT om.organization_id FROM org_memberships')) return [[{ organization_id: 41 }]];
    if (q.startsWith('SELECT DISTINCT user_id FROM org_memberships')) return [[{ user_id: 1 }, { user_id: 2 }]];
    if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) return [[{ user_id: 1 }, { user_id: 2 }]];
    if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) return [[...state.users]];
    if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code')) {
      return [[
        { id: 10, user_id: 1, role_code: 'platform_admin', status: 'active' },
        { id: 11, user_id: 2, role_code: 'platform_admin', status: state.targetIsPlatformAdmin ? 'active' : 'revoked' },
      ]];
    }
    if (q.startsWith('SELECT id, user_id, organization_id, status FROM org_memberships')) {
      return [[
        { id: 51, user_id: 1, organization_id: 41, status: 'active' },
        { id: 52, user_id: 2, organization_id: 41, status: 'active' },
      ]];
    }
    if (q.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles')) {
      return [[
        { id: 61, org_membership_id: 51, role_code: 'org_admin', status: 'active' },
        { id: 62, org_membership_id: 52, role_code: 'org_admin', status: 'active' },
      ]];
    }
    if (q.startsWith('UPDATE users SET email_normalized')) { state.users[1].status = 'disabled_pseudonymized'; return [{ affectedRows: 1 }, []]; }
    return [{ affectedRows: 1, insertId: 99 }, []];
  } };
  tx.execute = withClosureRequest(tx.execute, { targetUserId: 2 });
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: { async withTransaction(cb) { const out = await cb(tx); state.commits += 1; return out; } },
    auditWriter: { async record(e) { state.audit.push(e); } },
    policyEvaluator: evaluateAuthorization,
    accountClosureParticipants: [{ name: 'obs', async execute({ closure }) { state.participantClosures.push(closure); } }],
  });
  const service = createAccountLifecycleService({ coordinator, verifyStepUp: async () => true });
  const close = () => confirmClosure(service, { userId: 1, tokenVersion: '4' });
  await assert.rejects(close(), (error) => error.code === 'PLATFORM_ROLE_MUST_BE_REVOKED');
  assert.equal(state.participantClosures.length, 0);
  state.targetIsPlatformAdmin = false;
  const result = await close();
  assert.equal(result.data.status, 'approved');
  assert.equal(state.users[1].status, 'disabled_pseudonymized');
  assert.equal(state.participantClosures.length, 1);
  assert.equal(state.audit.length, 1);
});

function makeTwoPlatformAdminHarness({ admin1Status = 'active', admin2Status = 'active', thirdAdmin = true } = {}) {
  const state = {
    users: [
      { id: 1, public_id: USER, status: admin1Status, token_version: '4', email_verified_at: new Date('2026-01-01T00:00:00Z') },
      { id: 2, public_id: TARGET, status: admin2Status, token_version: '8', email_verified_at: new Date('2026-01-02T00:00:00Z') },
    ],
    platformGrants: [
      { id: 10, user_id: 1, role_code: 'platform_admin', status: 'active' },
      { id: 11, user_id: 2, role_code: 'platform_admin', status: 'active' },
    ],
    statements: [],
    audit: [],
    participantClosures: [],
    commits: 0,
    rollbacks: 0,
  };
  const tx = {
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/gu, ' ').trim();
      state.statements.push([q, params]);
      if (q.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id = ?')) {
        return [[state.users.find((u) => String(u.id) === String(params[0]))].filter(Boolean)];
      }
      if (q.startsWith('SELECT role_code FROM platform_role_grants WHERE user_id = ? AND status')) {
        return [[...state.platformGrants.filter((g) => String(g.user_id) === String(params[0]) && g.status === 'active').map((g) => ({ role_code: g.role_code }))]];
      }
      if (q.startsWith('SELECT id, public_id FROM users WHERE public_id = ?')) {
        const user = state.users.find((u) => u.public_id === params[0]);
        return [[...(user ? [{ id: user.id, public_id: user.public_id }] : [])]];
      }
      if (q.startsWith('SELECT id, public_id FROM users WHERE id = ?')) {
        const user = state.users.find((u) => String(u.id) === String(params[0]));
        return [[...(user ? [{ id: user.id, public_id: user.public_id }] : [])]];
      }
      if (q.startsWith('SELECT DISTINCT om.organization_id FROM org_memberships')) return [[]];
      if (q.startsWith('SELECT DISTINCT user_id FROM platform_role_grants')) {
        return [[...state.platformGrants.filter((g) => g.role_code === 'platform_admin' && g.status === 'active').map((g) => ({ user_id: g.user_id }))]];
      }
      if (q.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN (')) {
        const ids = new Set(params.map(String));
        return [[...state.users.filter((u) => ids.has(String(u.id)))]];
      }
      if (q.startsWith('SELECT id, user_id, role_code, status FROM platform_role_grants WHERE role_code')) {
        return [[...state.platformGrants.filter((g) => g.role_code === 'platform_admin')]];
      }
      if (q.startsWith("UPDATE platform_role_grants SET status = 'revoked'")) {
        const targetId = params[1];
        for (const grant of state.platformGrants) {
          if (String(grant.user_id) === String(targetId) && grant.status === 'active') grant.status = 'revoked';
        }
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith('UPDATE users SET email_normalized')) {
        const user = state.users.find((u) => String(u.id) === String(params[2]));
        if (user) { user.status = 'disabled_pseudonymized'; user.token_version = String(BigInt(user.token_version) + 1n); }
        return [{ affectedRows: 1 }, []];
      }
      if (q.startsWith('UPDATE users SET status =')) {
        const user = state.users.find((u) => String(u.id) === String(params[2]));
        if (user) { user.status = params[0]; user.token_version = String(BigInt(user.token_version) + 1n); }
        return [{ affectedRows: 1 }, []];
      }
      return [{ affectedRows: 1, insertId: 99 }, []];
    },
  };
  if (thirdAdmin) tx.execute = withClosureRequest(tx.execute, { targetUserId: 2 });
  const dbGateway = {
    async withTransaction(cb) {
      const previous = structuredClone(state);
      try {
        const result = await cb(tx);
        state.commits += 1;
        return result;
      } catch (error) {
        Object.assign(state, previous);
        state.rollbacks += 1;
        throw error;
      }
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter: { async record(e) { const { tx: _tx, ...clean } = e; state.audit.push(clean); } },
    policyEvaluator: evaluateAuthorization,
    accountClosureParticipants: [{ name: 'obs', async execute({ closure }) { state.participantClosures.push(closure); } }],
  });
  const service = createAccountLifecycleService({ coordinator, verifyStepUp: async () => true });
  return { state, service };
}

test('locking a second Platform Admin opens a numbered incident, and closing needs the role removed first', async () => {
  const { state, service } = makeTwoPlatformAdminHarness();
  const authContext = { userId: 1, tokenVersion: '4' };
  const locked = await service.changeStatus({
    authContext, targetUserPublicId: TARGET, status: 'suspended', reason: 'Containment', stepUpPassword: 'test-only-password', externalRef: ' HD-42 ',
  });
  assert.match(locked.data.incidentCode, /^SC-\d{8}-[A-HJKMNP-Z2-9]{6}$/u, 'the system gives the number');
  assert.equal(state.users[1].status, 'suspended');
  assert.equal(state.platformGrants[1].status, 'active');
  const [, params] = state.statements.find(([sql]) => sql.startsWith('INSERT INTO account_security_incidents'));
  assert.ok(params.includes(locked.data.incidentCode) && params.includes('HD-42'));

  await assert.rejects(confirmClosure(service, authContext), (error) => error.code === 'PLATFORM_ROLE_MUST_BE_REVOKED');
  state.platformGrants[1].status = 'revoked';
  assert.equal((await confirmClosure(service, authContext)).data.status, 'approved');
  assert.equal(state.users[1].status, 'disabled_pseudonymized');
  assert.equal(state.users[0].status, 'active');
  assert.equal(state.participantClosures.length, 1);
});

test('one person cannot close an account: the status change refuses it and the asker cannot confirm', async () => {
  const oneStep = makeAdminTargetHarness();
  await assert.rejects(oneStep.service.changeStatus({
    authContext, targetUserPublicId: TARGET, status: 'disabled_pseudonymized', reason: 'Close', stepUpPassword: 'pw',
  }), (error) => error.statusCode === 422);
  const cases = [
    [{ request: { requested_by_user_id: '1' } }, 'approve', 'RECUSAL_REQUIRED'],
    [{ request: { requested_by_user_id: '1' } }, 'reject', 'RECUSAL_REQUIRED'],
    [{}, 'cancel', 'RECUSAL_REQUIRED'],
    [{ request: { expired: 1 } }, 'approve', 'STATE_CONFLICT'],
    [{ request: { status: 'rejected' } }, 'approve', 'STATE_CONFLICT'],
    [{ requesterActive: false }, 'approve', 'REQUESTER_NOT_ADMIN'],
  ];
  for (const [closureRequest, decision, code] of cases) {
    const { state, service } = makeAdminTargetHarness({ closureRequest });
    await assert.rejects(confirmClosure(service, authContext, { decision }), (error) => error.code === code, `${decision} ${code}`);
    assert.equal(state.users[1].status, 'active');
    assert.equal(state.participantClosures.length, 0);
    // A refused person is written down; a request that is simply over is not.
    assert.equal(state.audit.length, code === 'RECUSAL_REQUIRED' ? 1 : 0);
  }
  for (const [closureRequest, decision] of [[{}, 'reject'], [{ requesterActive: false }, 'reject'], [{ request: { requested_by_user_id: '1' } }, 'cancel']]) {
    const { state, service } = makeAdminTargetHarness({ closureRequest });
    await confirmClosure(service, authContext, { decision });
    assert.equal(state.users[1].status, 'active');
    assert.equal(state.audit[0].actionCode, decision === 'reject' ? 'ACCOUNT_CLOSURE_REJECTED' : 'ACCOUNT_CLOSURE_REQUEST_CANCELLED');
  }
});

test('the chosen group owners come from the stored request, not from the person who confirms', async () => {
  const successors = [{ groupPublicId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', successorUserPublicId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }];
  const { state, service } = makeAdminTargetHarness({ closureRequest: { successors } });
  await confirmClosure(service, authContext);
  assert.deepEqual(state.participantClosures[0].communityOwnerSuccessors, successors);
});

test('still protects the sole active Platform Admin when the second Platform Admin is suspended', async () => {
  const { state, service } = makeTwoPlatformAdminHarness({ admin1Status: 'active', admin2Status: 'suspended', thirdAdmin: false });
  await assert.rejects(
    service.changeStatus({
      authContext: { userId: 1, tokenVersion: state.users[0].token_version },
      targetUserPublicId: USER,
      status: 'suspended',
      reason: 'Should fail',
      stepUpPassword: 'test-only-password',
    }),
    (error) => error instanceof AppError && error.code === 'LAST_PLATFORM_ADMIN_PROTECTED',
  );
  await assert.rejects(
    service.selfDelete({
      authContext: { userId: 1, tokenVersion: state.users[0].token_version },
      confirmation: true,
      currentPassword: 'test-only-password',
    }),
    (error) => error instanceof AppError && error.code === 'LAST_ADMIN_PROTECTED',
  );
  assert.equal(state.users[0].status, 'active');
  assert.equal(state.participantClosures.length, 0);
  assert.equal(state.audit.length, 0);
  assert.equal(state.rollbacks, 2);
});

test('refuses to close or self-delete an account that still holds Platform Admin', async () => {
  const { state, service } = makeTwoPlatformAdminHarness();
  await assert.rejects(confirmClosure(service, { userId: 1, tokenVersion: state.users[0].token_version }), (error) => error.code === 'PLATFORM_ROLE_MUST_BE_REVOKED');
  await assert.rejects(service.selfDelete({
    authContext: { userId: 1, tokenVersion: state.users[0].token_version },
    confirmation: true,
    currentPassword: 'test-only-password',
  }), (error) => error.code === 'PLATFORM_ROLE_MUST_BE_REVOKED');
  assert.equal(state.participantClosures.length, 0);
});

test('suspending an account revokes outstanding user_security_tokens and reset confirm does not leak suspended status', async () => {
  const { state, service } = makeAdminTargetHarness();
  await service.changeStatus({
    authContext: { userId: 1, tokenVersion: '4' },
    targetUserPublicId: TARGET,
    status: 'suspended',
    reason: 'Suspicious activity',
    stepUpPassword: 'test-only-password',
  });
  assert.ok(
    state.statements.some(([sql]) => sql.includes('UPDATE user_security_tokens SET revoked_at = UTC_TIMESTAMP(3)') && sql.includes('consumed_at IS NULL AND revoked_at IS NULL')),
    'expected suspension to revoke active user_security_tokens',
  );

  // Rollback must leave user active when audit fails after token revocation statement.
  const rolledBack = makeAdminTargetHarness({ auditFailure: new Error('audit down') });
  await assert.rejects(
    rolledBack.service.changeStatus({
      authContext: { userId: 1, tokenVersion: '4' },
      targetUserPublicId: TARGET,
      status: 'suspended',
      reason: 'Should roll back',
      stepUpPassword: 'test-only-password',
    }),
    /audit down/u,
  );
  assert.equal(rolledBack.state.users[1].status, 'active');
  assert.equal(rolledBack.state.rollbacks, 1);

  // confirmPasswordReset must return uniform 401 INVALID_RESET_TOKEN for suspended users (never 403 ACCOUNT_SUSPENDED).
  const authService = createAuthService({
    authRepository: {
      findResetContextByTokenHash: async () => ({
        tokenPurpose: 'password_reset',
        consumedAt: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        userStatus: 'suspended',
        emailNormalized: 'user@example.test',
        displayName: 'User',
      }),
      confirmPasswordReset: async () => { throw new Error('must not be called'); },
    },
    jwtService: {},
    mailer: {},
    config: { APP_BASE_URL: 'http://localhost:5173', EMAIL_VERIFY_TTL_MINUTES: 60, PASSWORD_RESET_TTL_MINUTES: 30 },
  });
  await assert.rejects(
    authService.confirmPasswordReset({
      payload: { token: 'A'.repeat(43), newPassword: 'ValidPassword!12345' },
      requestId: '22222222-2222-4222-8222-222222222222',
    }),
    (error) => error instanceof AppError && error.statusCode === 401 && error.code === 'INVALID_RESET_TOKEN',
  );
});
