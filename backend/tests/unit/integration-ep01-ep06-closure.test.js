import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccountLifecycleService } from '../../src/modules/identity/account-lifecycle.service.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import {
  COMMUNITY_CLOSURE_PARTICIPANT_NAME,
  createCommunityClosureParticipant,
} from '../../src/modules/community/community-closure.participant.js';

const ADMIN_ID = '1';
const ADMIN_PUBLIC_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '2';
const TARGET_PUBLIC_ID = '22222222-2222-4222-8222-222222222222';
const CO_OWNER_ID = '3';
const CO_OWNER_PUBLIC_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_ID = '4';
const MEMBER_PUBLIC_ID = '44444444-4444-4444-8444-444444444444';
const INELIGIBLE_ID = '5';
const INELIGIBLE_PUBLIC_ID = '55555555-5555-4555-8555-555555555555';
const GROUP_A_ID = '10';
const GROUP_A_PUBLIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GROUP_B_ID = '20';
const GROUP_B_PUBLIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function createBaseState() {
  return {
    users: [
      { id: ADMIN_ID, public_id: ADMIN_PUBLIC_ID, status: 'active', display_name: 'Admin', email_display: 'admin@example.test', email_normalized: 'admin@example.test', email_verified_at: '2026-01-01', token_version: 1, pseudonymized_at: null, deletion_source: null },
      { id: TARGET_ID, public_id: TARGET_PUBLIC_ID, status: 'active', display_name: 'Target User', email_display: 'target@example.test', email_normalized: 'target@example.test', email_verified_at: '2026-01-01', token_version: 1, pseudonymized_at: null, deletion_source: null },
      { id: CO_OWNER_ID, public_id: CO_OWNER_PUBLIC_ID, status: 'active', display_name: 'Co Owner', email_display: 'co@example.test', email_normalized: 'co@example.test', email_verified_at: '2026-01-01', token_version: 1, pseudonymized_at: null, deletion_source: null },
      { id: MEMBER_ID, public_id: MEMBER_PUBLIC_ID, status: 'active', display_name: 'Member User', email_display: 'member@example.test', email_normalized: 'member@example.test', email_verified_at: '2026-01-01', token_version: 1, pseudonymized_at: null, deletion_source: null },
      { id: INELIGIBLE_ID, public_id: INELIGIBLE_PUBLIC_ID, status: 'active', display_name: 'Unverified', email_display: 'unv@example.test', email_normalized: 'unv@example.test', email_verified_at: null, token_version: 1, pseudonymized_at: null, deletion_source: null },
    ],
    platformRoleGrants: [
      { user_id: ADMIN_ID, role_code: 'platform_admin', status: 'active' },
    ],
    orgMemberships: [],
    membershipRoles: [],
    organizations: [],
    studyGroups: [],
    groupMemberships: [],
    communityPosts: [
      { id: '101', study_group_id: GROUP_A_ID, author_user_id: TARGET_ID, body: 'Preserved post' },
    ],
    postComments: [
      { id: '201', post_id: '101', author_user_id: TARGET_ID, body: 'Preserved comment' },
    ],
    contentReports: [
      { id: '301', target_id: '101', status: 'open' },
    ],
    moderationActions: [
      { id: '401', report_id: '301', action: 'dismiss' },
    ],
    accountStatusHistory: [],
    auditLogs: [],
  };
}

function createFakeDbGateway(initialState, { failAudit = false, failParticipantAction = null } = {}) {
  let state = structuredClone(initialState);
  let txCount = 0;

  function makeExecutor(working) {
    return {
      async execute(sql, params = []) {
        const q = sql.replace(/\s+/g, ' ').trim();

        if (failAudit && q.startsWith('INSERT INTO audit_logs')) {
          throw new Error('SIMULATED_AUDIT_FAILURE');
        }
        if (q.startsWith('INSERT INTO audit_logs')) {
          const [requestId, actorUserId, organizationId, actionCode, targetType, targetRef, outcome, reasonText, metadataJson] = params;
          if (failParticipantAction && actionCode === failParticipantAction) {
            throw new Error('SIMULATED_PARTICIPANT_FAILURE');
          }
          working.auditLogs.push({ requestId, actorUserId, organizationId, actionCode, targetType, targetRef, outcome, reasonText, metadataJson });
          return [{ insertId: working.auditLogs.length, affectedRows: 1 }];
        }

        if (q.startsWith('INSERT INTO account_status_history')) {
          if (q.includes("'disabled_pseudonymized'")) {
            const [userId, prev, actorId, reasonText, requestId] = params;
            working.accountStatusHistory.push({ userId, prev, next: 'disabled_pseudonymized', actorId, reasonText, requestId });
          } else {
            const [userId, prev, next, actorId, reasonText, requestId] = params;
            working.accountStatusHistory.push({ userId, prev, next, actorId, reasonText, requestId });
          }
          return [{ affectedRows: 1 }];
        }

        if (q.includes('FROM users u') && q.includes('WHERE u.id = ?') && !q.includes('group_memberships')) {
          const user = working.users.find((u) => u.id === String(params[0]));
          return [user ? [user] : []];
        }
        if (q.includes('FROM users WHERE public_id = ?')) {
          const user = working.users.find((u) => u.public_id === String(params[0]));
          return [user ? [{ id: user.id, public_id: user.public_id, status: user.status }] : []];
        }
        if (q.includes('FROM users WHERE id IN (')) {
          const ids = params.map(String);
          const rows = working.users
            .filter((u) => ids.includes(String(u.id)))
            .sort((a, b) => Number(a.id) - Number(b.id));
          return [rows];
        }
        if (q.includes('FROM users WHERE id = ?')) {
          const user = working.users.find((u) => u.id === String(params[0]));
          return [user ? [user] : []];
        }
        if (q.includes('FROM platform_role_grants') && q.includes('WHERE user_id = ?')) {
          const roles = working.platformRoleGrants
            .filter((g) => g.user_id === String(params[0]) && g.status === 'active')
            .map((g) => ({ role_code: g.role_code }));
          return [roles];
        }
        if (q.includes('FROM platform_role_grants') && q.includes("role_code = 'platform_admin'")) {
          const rows = working.platformRoleGrants
            .filter((g) => g.role_code === 'platform_admin' && g.status === 'active')
            .map((g, idx) => ({
              id: String(idx + 1),
              user_id: g.user_id,
              role_code: g.role_code,
              status: g.status,
            }));
          return [rows];
        }
        if (q.includes('FROM org_memberships om') && q.includes('membership_roles')) {
          return [[]];
        }
        if (q.includes('FROM credentials')) {
          return [[{ password_hash: 'mock-hash' }]];
        }
        if (q.startsWith('UPDATE auth_sessions') || q.startsWith('DELETE FROM auth_sessions') || q.startsWith('DELETE FROM user_security_tokens') || q.startsWith('DELETE FROM credentials')) {
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith('DELETE FROM learner_profiles') || q.startsWith('UPDATE ') && (q.includes('learning_journals') || q.includes('skill_evidence_reviews') || q.includes('user_skills') || q.includes('career_goals') || q.includes('org_memberships') || q.includes('membership_roles') || q.includes('platform_role_grants'))) {
          return [{ affectedRows: 1 }];
        }
        if (q.startsWith('UPDATE users SET email_normalized = ?')) {
          const [, deletionSource, userId] = params;
          const user = working.users.find((u) => u.id === String(userId));
          if (user) {
            user.display_name = '[Deleted User]';
            user.email_display = '[Deleted]';
            user.status = 'disabled_pseudonymized';
            user.deletion_source = deletionSource;
          }
          return [{ affectedRows: user ? 1 : 0 }];
        }
        if (q.includes('FROM group_memberships gm') && q.includes('WHERE gm.user_id = ?')) {
          const rows = working.groupMemberships
            .filter((m) => m.user_id === String(params[0]) && ['pending', 'active'].includes(m.status))
            .map((m) => {
              const g = working.studyGroups.find((sg) => sg.id === m.study_group_id);
              return {
                membership_id: m.id,
                study_group_id: m.study_group_id,
                user_id: m.user_id,
                role_code: m.role_code,
                membership_status: m.status,
                group_public_id: g.public_id,
                visibility: g.visibility,
                organization_id: g.organization_id,
                group_status: g.status,
              };
            })
            .sort((a, b) => Number(a.study_group_id) - Number(b.study_group_id));
          return [rows];
        }
        if (q.includes('FROM group_memberships gm') && q.includes('WHERE gm.study_group_id = ?')) {
          const rows = working.groupMemberships
            .filter((m) => m.study_group_id === String(params[0]) && m.status === 'active')
            .map((m) => {
              const u = working.users.find((user) => user.id === m.user_id);
              const g = working.studyGroups.find((sg) => sg.id === m.study_group_id);
              const om = working.orgMemberships.find((o) => o.organization_id === g.organization_id && o.user_id === m.user_id);
              const org = working.organizations.find((o) => o.id === g.organization_id);
              return {
                membership_id: m.id,
                user_id: m.user_id,
                role_code: m.role_code,
                membership_status: m.status,
                user_public_id: u.public_id,
                user_status: u.status,
                email_verified_at: u.email_verified_at,
                org_membership_status: om?.status ?? null,
                organization_status: org?.status ?? null,
              };
            })
            .sort((a, b) => Number(a.user_id) - Number(b.user_id));
          return [rows];
        }
        if (q.startsWith("UPDATE group_memberships SET status = 'removed', role_code = 'member'")) {
          const m = working.groupMemberships.find((row) => row.id === String(params[0]));
          if (m) { m.status = 'removed'; m.role_code = 'member'; }
          return [{ affectedRows: m ? 1 : 0 }];
        }
        if (q.startsWith("UPDATE group_memberships SET role_code = 'group_owner'")) {
          const m = working.groupMemberships.find((row) => row.id === String(params[0]));
          if (m) { m.role_code = 'group_owner'; }
          return [{ affectedRows: m ? 1 : 0 }];
        }
        if (q.startsWith("UPDATE study_groups SET status = 'archived'")) {
          const g = working.studyGroups.find((row) => row.id === String(params[0]));
          if (g) { g.status = 'archived'; }
          return [{ affectedRows: g ? 1 : 0 }];
        }
        if (q.includes('community_posts') || q.includes('post_comments') || q.includes('content_reports') || q.includes('moderation_actions')) {
          throw new Error(`unexpected query ${q}`);
        }
        return [[]];
      },
    };
  }

  return {
    getState: () => structuredClone(state),
    getTxCount: () => txCount,
    async withTransaction(fn) {
      txCount += 1;
      const working = structuredClone(state);
      const result = await fn(makeExecutor(working));
      state = working;
      return result;
    },
  };
}

function buildComposed(state, opts = {}) {
  const dbGateway = createFakeDbGateway(state, opts);
  const auditWriter = createAuditWriter();
  const communityParticipant = createCommunityClosureParticipant({ auditWriter });
  assert.equal(communityParticipant.name, COMMUNITY_CLOSURE_PARTICIPANT_NAME);
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter,
    policyEvaluator: evaluateAuthorization,
    accountClosureParticipants: opts.extraParticipants
      ? [communityParticipant, ...opts.extraParticipants]
      : [communityParticipant],
  });
  const service = createAccountLifecycleService({
    coordinator,
    verifyStepUp: async () => true,
  });
  return { dbGateway, service };
}

const adminAuth = { userId: ADMIN_ID, tokenVersion: 1 };
const ownerAuth = { userId: TARGET_ID, tokenVersion: 1 };

test('1. closes non-group user cleanly and keeps generic audit_logs.reason_text null', async () => {
  const { dbGateway, service } = buildComposed(createBaseState());
  const res = await service.changeStatus({
    authContext: adminAuth,
    targetUserPublicId: TARGET_PUBLIC_ID,
    status: 'disabled_pseudonymized',
    reason: 'User support ticket #42 confidential note',
    stepUpPassword: 'valid-password',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(dbGateway.getTxCount(), 1);
  const after = dbGateway.getState();
  const target = after.users.find((u) => u.id === TARGET_ID);
  assert.equal(target.display_name, '[Deleted User]');
  assert.equal(after.accountStatusHistory[0].reasonText, 'User support ticket #42 confidential note');
  const audit = after.auditLogs.find((a) => a.actionCode === 'ACCOUNT_DISABLED_PSEUDONYMIZED');
  assert.equal(audit.reasonText, null);
});

test('2. non-sole owner removes membership without promoting members or archiving group', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: CO_OWNER_ID, role_code: 'group_owner', status: 'active' },
    { id: '3', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await service.selfDelete({ authContext: ownerAuth, confirmation: true, currentPassword: 'valid-password' });
  const after = dbGateway.getState();
  assert.equal(after.studyGroups[0].status, 'active');
  assert.equal(after.groupMemberships.find((m) => m.user_id === TARGET_ID).status, 'removed');
  assert.equal(after.groupMemberships.find((m) => m.user_id === CO_OWNER_ID).role_code, 'group_owner');
  assert.equal(after.groupMemberships.find((m) => m.user_id === MEMBER_ID).role_code, 'member');
});

test('3. sole owner with eligible members succeeds when Platform Admin designates successor and preserves history', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await service.changeStatus({
    authContext: adminAuth,
    targetUserPublicId: TARGET_PUBLIC_ID,
    status: 'disabled_pseudonymized',
    reason: 'Admin closure with handoff',
    stepUpPassword: 'valid-password',
    communityOwnerSuccessors: [{ groupPublicId: GROUP_A_PUBLIC_ID, successorUserPublicId: MEMBER_PUBLIC_ID }],
  });
  assert.equal(dbGateway.getTxCount(), 1);
  const after = dbGateway.getState();
  assert.equal(after.groupMemberships.find((m) => m.user_id === MEMBER_ID).role_code, 'group_owner');
  assert.equal(after.groupMemberships.find((m) => m.user_id === TARGET_ID).status, 'removed');
  assert.equal(after.communityPosts.length, 1);
  assert.equal(after.postComments.length, 1);
  assert.equal(after.contentReports.length, 1);
  assert.equal(after.moderationActions.length, 1);
  assert.equal(after.users.find((u) => u.id === TARGET_ID).display_name, '[Deleted User]');
});

test('4. invalid successor returns 422 INVALID_GROUP_OWNER_SUCCESSOR and rolls back entire closure', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: INELIGIBLE_ID, role_code: 'member', status: 'active' },
    { id: '3', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await assert.rejects(
    () => service.changeStatus({
      authContext: adminAuth,
      targetUserPublicId: TARGET_PUBLIC_ID,
      status: 'disabled_pseudonymized',
      reason: 'Invalid successor test',
      stepUpPassword: 'valid-password',
      communityOwnerSuccessors: [{ groupPublicId: GROUP_A_PUBLIC_ID, successorUserPublicId: INELIGIBLE_PUBLIC_ID }],
    }),
    (err) => err.statusCode === 422 && err.code === 'INVALID_GROUP_OWNER_SUCCESSOR',
  );
  const after = dbGateway.getState();
  assert.equal(after.users.find((u) => u.id === TARGET_ID).status, 'active');
  assert.equal(after.auditLogs.length, 0);
});

test('5. missing successor when required returns 409 GROUP_OWNER_SUCCESSOR_REQUIRED and rolls back closure', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await assert.rejects(
    () => service.selfDelete({ authContext: ownerAuth, confirmation: true, currentPassword: 'valid-password' }),
    (err) => err.statusCode === 409 && err.code === 'GROUP_OWNER_SUCCESSOR_REQUIRED',
  );
  assert.equal(dbGateway.getState().users.find((u) => u.id === TARGET_ID).status, 'active');
});

test('6. sole owner with zero eligible members archives group and preserves history', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: INELIGIBLE_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await service.selfDelete({ authContext: ownerAuth, confirmation: true, currentPassword: 'valid-password' });
  const after = dbGateway.getState();
  assert.equal(after.studyGroups[0].status, 'archived');
  assert.equal(after.communityPosts.length, 1);
  assert.equal(after.postComments.length, 1);
  assert.equal(after.contentReports.length, 1);
  assert.equal(after.moderationActions.length, 1);
});

test('7. multi-group sole owner transfers one group and archives another in the same caller transaction', async () => {
  const state = createBaseState();
  state.studyGroups.push(
    { id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' },
    { id: GROUP_B_ID, public_id: GROUP_B_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' },
  );
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
    { id: '3', study_group_id: GROUP_B_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state);
  await service.changeStatus({
    authContext: adminAuth,
    targetUserPublicId: TARGET_PUBLIC_ID,
    status: 'disabled_pseudonymized',
    reason: 'Multi-group handoff',
    stepUpPassword: 'valid-password',
    communityOwnerSuccessors: [{ groupPublicId: GROUP_A_PUBLIC_ID, successorUserPublicId: MEMBER_PUBLIC_ID }],
  });
  assert.equal(dbGateway.getTxCount(), 1);
  const after = dbGateway.getState();
  assert.equal(after.studyGroups.find((g) => g.id === GROUP_A_ID).status, 'active');
  assert.equal(after.studyGroups.find((g) => g.id === GROUP_B_ID).status, 'archived');
  assert.equal(after.groupMemberships.find((m) => m.study_group_id === GROUP_A_ID && m.user_id === MEMBER_ID).role_code, 'group_owner');
});

test('8. participant failure rolls back entire closure and community transfer', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
    { id: '2', study_group_id: GROUP_A_ID, user_id: MEMBER_ID, role_code: 'member', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state, {
    extraParticipants: [{
      name: 'failing-test-participant',
      async execute() { throw new Error('BOOM_PARTICIPANT'); },
    }],
  });
  await assert.rejects(
    () => service.changeStatus({
      authContext: adminAuth,
      targetUserPublicId: TARGET_PUBLIC_ID,
      status: 'disabled_pseudonymized',
      reason: 'Rollback check',
      stepUpPassword: 'valid-password',
      communityOwnerSuccessors: [{ groupPublicId: GROUP_A_PUBLIC_ID, successorUserPublicId: MEMBER_PUBLIC_ID }],
    }),
    /BOOM_PARTICIPANT/,
  );
  const after = dbGateway.getState();
  assert.equal(after.users.find((u) => u.id === TARGET_ID).status, 'active');
  assert.equal(after.groupMemberships.find((m) => m.user_id === MEMBER_ID).role_code, 'member');
  assert.equal(after.auditLogs.length, 0);
});

test('9. audit writer failure rolls back entire closure and group transfer/archive', async () => {
  const state = createBaseState();
  state.studyGroups.push({ id: GROUP_A_ID, public_id: GROUP_A_PUBLIC_ID, visibility: 'public', organization_id: null, status: 'active' });
  state.groupMemberships.push(
    { id: '1', study_group_id: GROUP_A_ID, user_id: TARGET_ID, role_code: 'group_owner', status: 'active' },
  );
  const { dbGateway, service } = buildComposed(state, { failAudit: true });
  await assert.rejects(
    () => service.selfDelete({ authContext: ownerAuth, confirmation: true, currentPassword: 'valid-password' }),
    /SIMULATED_AUDIT_FAILURE/,
  );
  const after = dbGateway.getState();
  assert.equal(after.users.find((u) => u.id === TARGET_ID).status, 'active');
  assert.equal(after.studyGroups[0].status, 'active');
});
