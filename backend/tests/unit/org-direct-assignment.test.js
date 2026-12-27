import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  createOrgAssignmentIpPreParserMiddleware,
  createOrgAssignmentRouter,
} from '../../src/modules/trust-governance/org-assignment.routes.js';
import { createFoundationApp } from '../../src/http/app.js';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAuthzTransactionCoordinator } from '../../src/modules/trust-governance/authz-tx.js';
import { createOrgAssignmentService } from '../../src/modules/trust-governance/org-assignment.service.js';
import { evaluateAuthorization } from '../../src/modules/trust-governance/permission-policy.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ORG_PUBLIC_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';

function createAssignmentHarness({ actorRoles = ['org_admin'], targetVerified = true, targetStatus = 'active', targetSelf = false, existingTargetMembership = null, orgStatus = 'approved', actorHasMembership = true, auditWriter = null } = {}) {
  const actorId = 1;
  const targetId = targetSelf ? actorId : 2;
  const state = {
    organization: { id: 3, public_id: ORG_PUBLIC_ID, status: orgStatus },
    users: [
      { id: actorId, public_id: 'actor-public-id', status: 'active', token_version: '4', email_normalized: 'admin@example.test', email_verified_at: new Date() },
      ...(targetSelf ? [] : [{
        id: targetId,
        public_id: 'target-public-id',
        status: targetStatus,
        token_version: '1',
        email_normalized: 'learner@example.test',
        email_verified_at: targetVerified ? new Date() : null,
      }]),
    ],
    memberships: [
      ...(actorHasMembership ? [{ id: 10, user_id: actorId, organization_id: 3, status: 'active', permission_version: '1' }] : []),
      ...(existingTargetMembership ? [{
        id: 20,
        user_id: targetId,
        organization_id: 3,
        status: existingTargetMembership.status,
        permission_version: '3',
      }] : []),
    ],
    roles: [
      ...(actorHasMembership ? actorRoles.map((role, index) => ({ id: 30 + index, org_membership_id: 10, role_code: role, status: 'active' })) : []),
      ...(existingTargetMembership?.roles ?? []).map((role, index) => ({
        id: 40 + index,
        org_membership_id: 20,
        role_code: role.code,
        status: role.status,
      })),
    ],
    auditRows: [],
    shares: [{ id: 51, org_membership_id: 20, share_status: 'active' }],
    consents: [{ id: 52, owner_user_id: 2, grantee_user_id: 1, org_scope_id: 3, status: 'active' }],
    cases: [{ id: 53, organization_id: 3, assigned_handler_user_id: 2, status: 'assigned' }],
    proposals: [{ id: 54, organization_id: 3, owner_user_id: 2 }],
    cohorts: [{ id: 55, org_membership_id: 20, status: 'active' }],
    instructorAssignments: [{ id: 56, org_membership_id: 20, status: 'active' }],
    groupMemberships: [{ id: 57, study_group_id: 58, user_id: 2, status: 'active' }],
    sql: [],
    commits: 0,
    rollbacks: 0,
    nextMembershipId: 21,
    nextRoleId: 50,
  };

  async function execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    state.sql.push({ sql: normalized, params });
    if (normalized.startsWith('SELECT id, public_id, status FROM organizations WHERE public_id')) {
      return [[...(state.organization.public_id === params[0] ? [state.organization] : [])]];
    }
    if (normalized.startsWith('SELECT id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id =')) {
      return [[...state.users.filter((user) => String(user.id) === String(params[0]))]];
    }
    if (normalized.startsWith('SELECT id, organization_id, user_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id =')) {
      return [[...state.memberships.filter((membership) => String(membership.organization_id) === String(params[0]) && String(membership.user_id) === String(params[1]))]];
    }
    if (normalized.startsWith("SELECT role_code FROM membership_roles WHERE org_membership_id = ? AND status = 'active'")) {
      return [[...state.roles.filter((role) => String(role.org_membership_id) === String(params[0]) && role.status === 'active')]];
    }
    if (normalized.startsWith("SELECT id FROM users WHERE email_normalized = ? AND status = 'active'")) {
      const user = state.users.find((candidate) => candidate.email_normalized === params[0] && candidate.status === 'active' && candidate.email_verified_at !== null);
      return [[...(user ? [{ id: user.id }] : [])]];
    }
    if (normalized.startsWith('SELECT id, user_id FROM org_memberships WHERE id = ? AND organization_id = ?')) {
      return [[...state.memberships.filter((row) => String(row.id) === String(params[0]) && String(row.organization_id) === String(params[1]))]];
    }
    if (normalized.startsWith('SELECT id, user_id FROM org_memberships WHERE user_id = ? AND organization_id = ?')) {
      return [[...state.memberships.filter((row) => String(row.user_id) === String(params[0]) && String(row.organization_id) === String(params[1]))]];
    }
    if (normalized.startsWith('SELECT user_id FROM org_memberships WHERE id = ? AND organization_id = ?')) {
      return [[...state.memberships.filter((row) => String(row.id) === String(params[0]) && String(row.organization_id) === String(params[1])).map((row) => ({ user_id: row.user_id }))]];
    }
    if (normalized.startsWith("SELECT COUNT(*) AS total FROM org_memberships WHERE organization_id = ? AND status = 'active'")) {
      return [[{ total: state.memberships.filter((row) => String(row.organization_id) === String(params[0]) && row.status === 'active').length }]];
    }
    if (normalized.startsWith('SELECT om.id AS membershipId, u.public_id AS userPublicId')) {
      const rows = state.memberships.filter((row) => String(row.organization_id) === String(params[0]) && row.status === 'active').slice(0, params[1]).map((row) => {
        const user = state.users.find((candidate) => String(candidate.id) === String(row.user_id));
        return { membershipId: row.id, userPublicId: user.public_id, displayName: user.display_name ?? 'Test User', email: user.email_display ?? user.email_normalized };
      });
      return [rows];
    }
    if (normalized.startsWith('SELECT org_membership_id, role_code FROM membership_roles')) {
      const ids = params.map(String);
      return [[...state.roles.filter((row) => ids.includes(String(row.org_membership_id)) && row.status === 'active').map((row) => ({ org_membership_id: row.org_membership_id, role_code: row.role_code }))]];
    }
    if (normalized.startsWith('SELECT id, public_id, status FROM organizations WHERE id =')) {
      return [[...(String(state.organization.id) === String(params[0]) && state.organization.public_id === params[1] ? [state.organization] : [])]];
    }
    if (normalized.startsWith('SELECT id, public_id, status FROM organizations WHERE id = ? AND public_id = ? FOR UPDATE')) return [[state.organization]];
    if (normalized.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version, email_normalized, email_verified_at FROM users WHERE id IN')) {
      const ids = params.map(String);
      return [[...state.users.filter((user) => ids.includes(String(user.id))).sort((a, b) => Number(a.id) - Number(b.id))]];
    }
    if (normalized.startsWith('SELECT DISTINCT om.user_id FROM org_memberships om JOIN membership_roles mr')) {
      const orgId = String(params[0]);
      const adminUserIds = [...new Set(
        state.memberships
          .filter((row) => String(row.organization_id) === orgId && row.status === 'active')
          .filter((row) => state.roles.some((role) => String(role.org_membership_id) === String(row.id) && role.role_code === 'org_admin' && role.status === 'active'))
          .map((row) => row.user_id),
      )].sort((a, b) => Number(a) - Number(b));
      return [adminUserIds.map((user_id) => ({ user_id }))];
    }
    if (normalized.startsWith('SELECT id, public_id, status, email_verified_at, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN')) {
      const ids = params.map(String);
      return [[...state.users.filter((user) => ids.includes(String(user.id))).sort((a, b) => Number(a.id) - Number(b.id))]];
    }
    if (normalized.startsWith('SELECT id, public_id, status, CAST(token_version AS CHAR) AS token_version FROM users WHERE id IN')) {
      const ids = params.map(String);
      return [[...state.users.filter((user) => ids.includes(String(user.id))).sort((a, b) => Number(a.id) - Number(b.id))]];
    }
    if (normalized.startsWith('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships')) {
      if (normalized.includes('WHERE id = ?')) {
        return [[...state.memberships.filter((membership) => String(membership.id) === String(params[0]))]];
      }
      if (normalized.includes('WHERE organization_id = ? AND user_id = ? FOR UPDATE')) {
        return [[...state.memberships.filter((membership) => String(membership.organization_id) === String(params[0]) && String(membership.user_id) === String(params[1]))]];
      }
      if (normalized.includes('WHERE id = ? AND organization_id = ?')) {
        return [[...state.memberships.filter((membership) => String(membership.id) === String(params[0]) && String(membership.organization_id) === String(params[1]))]];
      }
      if (normalized.includes('WHERE organization_id = ? ORDER BY id ASC FOR UPDATE')) {
        return [[...state.memberships.filter((membership) => String(membership.organization_id) === String(params[0]))]];
      }
      const [organizationId, ...userIds] = params.map(String);
      return [[...state.memberships
        .filter((membership) => String(membership.organization_id) === organizationId && userIds.includes(String(membership.user_id)))
        .sort((a, b) => Number(a.id) - Number(b.id))]];
    }
    if (normalized.startsWith('SELECT id, org_membership_id, role_code, status FROM membership_roles')) {
      const membershipIds = params.map(String);
      return [[...state.roles
        .filter((role) => membershipIds.includes(String(role.org_membership_id)))
        .sort((a, b) => Number(a.id) - Number(b.id))]];
    }
    if (normalized.startsWith('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE id = ? AND organization_id = ?')) {
      return [[...state.memberships.filter((row) => String(row.id) === String(params[0]) && String(row.organization_id) === String(params[1]))]];
    }
    if (normalized.startsWith('SELECT id, user_id, organization_id, status, CAST(permission_version AS CHAR) AS permission_version FROM org_memberships WHERE organization_id = ? ORDER BY id ASC FOR UPDATE')) {
      return [[...state.memberships.filter((row) => String(row.organization_id) === String(params[0]))]];
    }
    if (normalized.startsWith('SELECT id FROM membership_scoped_shares')) return [[...state.shares.filter((row) => String(row.org_membership_id) === String(params[0]) && row.share_status === 'active')]];
    if (normalized.startsWith('SELECT id FROM consent_records')) return [[...state.consents.filter((row) => String(row.org_scope_id) === String(params[0]) && row.status === 'active' && (String(row.owner_user_id) === String(params[1]) || String(row.grantee_user_id) === String(params[2])))]];
    if (normalized.startsWith('SELECT id, status FROM support_cases')) return [[...state.cases.filter((row) => String(row.organization_id) === String(params[0]) && String(row.assigned_handler_user_id) === String(params[1]))]];
    if (normalized.startsWith('SELECT id FROM improvement_proposals')) return [[...state.proposals.filter((row) => String(row.organization_id) === String(params[0]) && String(row.owner_user_id) === String(params[1]))]];
    if (normalized.startsWith('SELECT id FROM cohort_memberships')) return [[...state.cohorts.filter((row) => String(row.org_membership_id) === String(params[0]))]];
    if (normalized.startsWith('SELECT id FROM instructor_assignments')) return [[...state.instructorAssignments.filter((row) => String(row.org_membership_id) === String(params[0]))]];
    if (normalized.startsWith('SELECT gm.id AS membership_id, gm.study_group_id, gm.user_id, gm.role_code, gm.status AS membership_status')) {
      return [state.groupMemberships.filter((row) => String(row.user_id) === String(params[0])).map((row) => ({
        membership_id: row.id, study_group_id: 70, user_id: row.user_id, role_code: 'member', membership_status: 'active', group_public_id: 'group-70', group_name: 'Nhóm', visibility: 'org_restricted', organization_id: 3, group_status: 'active',
      }))];
    }
    if (normalized.startsWith('UPDATE group_owner_offers')) return [{ affectedRows: 0 }];
    if (normalized.startsWith('UPDATE membership_scoped_shares')) { for (const row of state.shares.filter((item) => String(item.org_membership_id) === String(params[0]))) row.share_status = 'revoked'; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE consent_records')) { for (const row of state.consents.filter((item) => String(item.org_scope_id) === String(params[0]))) row.status = 'revoked'; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE support_cases')) { for (const row of state.cases.filter((item) => String(item.organization_id) === String(params[0]) && String(item.assigned_handler_user_id) === String(params[1]))) row.assigned_handler_user_id = null; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('INSERT INTO case_status_history')) return [{ insertId: 1, affectedRows: 1 }];
    if (normalized.startsWith('UPDATE improvement_proposals')) { for (const row of state.proposals.filter((item) => String(item.organization_id) === String(params[0]) && String(item.owner_user_id) === String(params[1]))) row.owner_user_id = null; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE cohort_memberships')) { for (const row of state.cohorts.filter((item) => String(item.org_membership_id) === String(params[0]))) row.status = 'revoked'; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE instructor_assignments')) { for (const row of state.instructorAssignments.filter((item) => String(item.org_membership_id) === String(params[0]))) row.status = 'revoked'; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE group_memberships')) { for (const row of state.groupMemberships.filter((item) => String(item.id) === String(params[0]))) row.status = 'removed'; return [{ affectedRows: 1 }]; }
    if (normalized.startsWith('UPDATE org_memberships')) {
      if (normalized.includes("SET status = 'revoked'")) {
        const row = state.memberships.find((item) => String(item.id) === String(params[2]));
        if (row) { row.status = 'revoked'; row.permission_version = String(Number(row.permission_version) + 1); }
        return [{ affectedRows: row ? 1 : 0 }];
      }
    }
    if (normalized.startsWith('INSERT INTO org_memberships')) {
      const membership = { id: state.nextMembershipId++, user_id: params[0], organization_id: params[1], status: 'active', permission_version: '1' };
      state.memberships.push(membership);
      return [{ insertId: membership.id, affectedRows: 1 }];
    }
    if (normalized.startsWith('UPDATE org_memberships')) {
      const membership = state.memberships.find((candidate) => String(candidate.id) === String(params[0]));
      if (normalized.includes("SET status = 'active'")) {
        const [actorIdParam, membershipId] = params;
        const row = state.memberships.find((candidate) => String(candidate.id) === String(membershipId));
        if (row) {
          row.status = 'active';
          row.permission_version = String(Number(row.permission_version) + 1);
          row.assigned_by_user_id = actorIdParam;
        }
      } else if (membership) {
        membership.permission_version = String(Number(membership.permission_version) + 1);
      }
      return [{ affectedRows: membership ? 1 : 0 }];
    }
    if (normalized.startsWith('UPDATE membership_roles')) {
      if (normalized.includes('WHERE org_membership_id = ? AND status =')) {
        for (const role of state.roles.filter((candidate) => String(candidate.org_membership_id) === String(params[1]) && candidate.status === 'active')) role.status = 'revoked';
        return [{ affectedRows: 1 }];
      }
      const role = state.roles.find((candidate) => String(candidate.id) === String(params[1]));
      if (role) role.status = normalized.includes("SET status = 'revoked'") ? 'revoked' : 'active';
      return [{ affectedRows: role ? 1 : 0 }];
    }
    if (normalized.startsWith('INSERT INTO membership_roles')) {
      state.roles.push({
        id: state.nextRoleId++,
        org_membership_id: params[0],
        role_code: params[1],
        status: 'active',
      });
      return [{ insertId: state.nextRoleId - 1, affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO user_onboarding_progress')) {
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith('INSERT INTO audit_logs')) {
      state.auditRows.push(params);
      return [{ insertId: state.auditRows.length, affectedRows: 1 }];
    }
    if (normalized.startsWith('UPDATE org_share_grants')) {
      return [{ affectedRows: 0 }];
    }
    if (normalized.startsWith('INSERT INTO org_share_grants')) {
      return [{ insertId: 1, affectedRows: 1 }];
    }
    if (normalized.startsWith('SELECT mr.assigned_by_user_id FROM membership_roles mr')) return [[]];
    throw new Error(`Unexpected test SQL: ${normalized}`);
  }

  const dbGateway = {
    async withConnection(callback) {
      return callback({ execute });
    },
    async withTransaction(callback) {
      const snapshot = structuredClone({
        organization: state.organization,
        users: state.users,
        memberships: state.memberships,
        roles: state.roles,
        auditRows: state.auditRows,
      shares: state.shares,
      consents: state.consents,
      cases: state.cases,
      proposals: state.proposals,
      cohorts: state.cohorts,
      instructorAssignments: state.instructorAssignments,
      groupMemberships: state.groupMemberships,
      });
      try {
        const result = await callback({ execute });
        state.commits += 1;
        return result;
      } catch (error) {
        state.organization = snapshot.organization;
        state.users = snapshot.users;
        state.memberships = snapshot.memberships;
        state.roles = snapshot.roles;
        state.auditRows = snapshot.auditRows;
        state.shares = snapshot.shares;
        state.consents = snapshot.consents;
        state.cases = snapshot.cases;
        state.proposals = snapshot.proposals;
        state.cohorts = snapshot.cohorts;
        state.instructorAssignments = snapshot.instructorAssignments;
        state.groupMemberships = snapshot.groupMemberships;
        state.rollbacks += 1;
        throw error;
      }
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway,
    auditWriter: auditWriter ?? createAuditWriter(),
    policyEvaluator: evaluateAuthorization,
  });
  const notifier = createFakeNotifier();
  const service = createOrgAssignmentService({ dbGateway, coordinator, notifier });
  return { state, dbGateway, service, notifier };
}

const validPayload = {
  email: 'Learner@Example.Test',
  roles: ['LEARNER'],
  reason: 'Approved organization membership assignment.',
};

test('[UNIT/MOCK] assignment creates a scoped membership, role, permission-version boundary and same-transaction audit', async () => {
  const { state, service } = createAssignmentHarness();
  const result = await service.assignMember({
    authContext: { userId: 1, tokenVersion: '4' },
    organizationPublicId: ORG_PUBLIC_ID,
    payload: validPayload,
    requestId: REQUEST_ID,
  });

  assert.equal(result.statusCode, 201);
  assert.deepEqual(result.data, {
    organizationId: ORG_PUBLIC_ID,
    membershipStatus: 'active',
    assignedRoles: ['LEARNER'],
  });
  assert.equal(state.memberships.filter((row) => row.user_id === 2).length, 1);
  assert.equal(state.roles.find((row) => row.org_membership_id === 21)?.role_code, 'learner');
  assert.equal(state.auditRows.length, 1);

  const orgLock = state.sql.findIndex((entry) => entry.sql.includes('FROM organizations WHERE id = ? AND public_id = ? FOR SHARE'));
  const usersLock = state.sql.findIndex((entry) => entry.sql.includes('FROM users WHERE id IN') && entry.sql.endsWith('FOR SHARE'));
  const membershipsLock = state.sql.findIndex((entry) => entry.sql.includes('FROM org_memberships') && entry.sql.endsWith('FOR UPDATE'));
  const rolesLock = state.sql.findIndex((entry) => entry.sql.includes('FROM membership_roles WHERE org_membership_id IN') && entry.sql.endsWith('FOR UPDATE'));
  const membershipInsert = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO org_memberships'));
  const roleInsert = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO membership_roles'));
  const auditInsert = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO audit_logs'));
  assert.ok(orgLock < usersLock && usersLock < membershipsLock && membershipsLock < rolesLock);
  assert.ok(rolesLock < membershipInsert && membershipInsert < roleInsert && roleInsert < auditInsert);
});

test('[UNIT/MOCK] member list is scoped to the authorized Organization and returns only roster fields', async () => {
  const harness = createAssignmentHarness({ existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] } });
  const result = await harness.service.listMembers({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, limit: 20, offset: 0 });
  assert.ok(result.items.some((item) => item.membershipId === '20' && item.userPublicId === 'target-public-id' && item.roles.includes('learner')));
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.pagination, { limit: 20, offset: 0, total: 2 });
  const rosterQuery = harness.state.sql.find(({ sql }) => sql.startsWith('SELECT om.id AS membershipId'));
  assert.match(rosterQuery.sql, /om\.organization_id = \?/u);
  assert.equal(rosterQuery.params[0], 3);
  assert.doesNotMatch(JSON.stringify(result), /password|token|journal/iu);
});

test('[UNIT/MOCK] role update atomically changes only allowlisted Org roles and increments permission version', async () => {
  const harness = createAssignmentHarness({ existingTargetMembership: { status: 'active', roles: [{ code: 'instructor', status: 'active' }] } });
  const result = await harness.service.updateMemberRoles({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20',
    payload: { roles: ['instructor', 'mentor'], reason: 'Approved role update.' }, requestId: REQUEST_ID,
  });
  assert.deepEqual(result.data, { membershipId: '20', roles: ['instructor', 'mentor'] });
  assert.equal(harness.state.memberships.find((row) => row.id === 20).permission_version, '4');
  assert.deepEqual(harness.state.roles.filter((row) => row.org_membership_id === 20 && row.status === 'active').map((row) => row.role_code).sort(), ['instructor', 'mentor']);
  assert.ok(harness.state.auditRows.some((row) => row[3] === 'ORG_MEMBER_ROLES_UPDATED'));
});

test('[UNIT/MOCK] role update rejects Org Admin escalation without changing membership roles', async () => {
  const harness = createAssignmentHarness({ existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] } });
  await assert.rejects(() => harness.service.updateMemberRoles({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20',
    payload: { roles: ['org_admin'], reason: 'Attempt role escalation.' }, requestId: REQUEST_ID,
  }), (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'FORBIDDEN');
  assert.deepEqual(harness.state.roles.filter((row) => row.org_membership_id === 20 && row.status === 'active').map((row) => row.role_code), ['learner']);
  assert.equal(harness.state.memberships.find((row) => row.id === 20)?.permission_version, '3');
  assert.ok(harness.state.auditRows.some((row) => row[3] === 'ORG_MEMBER_ROLES_UPDATED' && row[6] === 'denied'));
});

test('[UNIT/MOCK] role update changes the other roles of an org admin and never removes org_admin', async () => {
  const activeRoles = (harness) => harness.state.roles
    .filter((row) => row.org_membership_id === 20 && row.status === 'active').map((row) => row.role_code).sort();
  const update = (harness, roles) => harness.service.updateMemberRoles({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20',
    payload: { roles, reason: 'Change the teaching roles of an administrator.' }, requestId: REQUEST_ID,
  });
  // Older data may still hold org_admin beside another role: taking the extra one away is allowed.
  const admin = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'org_admin', status: 'active' }, { code: 'learner', status: 'active' }] },
  });
  await update(admin, []);
  assert.deepEqual(activeRoles(admin), ['org_admin']);
  await assert.rejects(() => update(admin, ['org_admin']), (error) => error.statusCode === 403 || error.statusCode === 422);
  for (const role of ['learner', 'instructor', 'mentor', 'employer']) {
    await assert.rejects(() => update(admin, [role]), (error) => error.details?.[0]?.issue === 'INCOMPATIBLE_ROLES');
  }
  assert.deepEqual(activeRoles(admin), ['org_admin']);

  const learner = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] },
  });
  await assert.rejects(() => update(learner, []), (error) => error.statusCode === 422);
  assert.deepEqual(activeRoles(learner), ['learner']);

  const selfUpdate = createAssignmentHarness();
  await assert.rejects(() => selfUpdate.service.updateMemberRoles({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '10',
    payload: { roles: ['learner'], reason: 'Attempt self role change.' }, requestId: REQUEST_ID,
  }), (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'SELF_ASSIGNMENT_FORBIDDEN');
  assert.deepEqual(selfUpdate.state.roles.filter((row) => row.org_membership_id === 10 && row.status === 'active').map((row) => row.role_code), ['org_admin']);
  assert.equal(selfUpdate.state.memberships.find((row) => row.id === 10)?.permission_version, '1');
  assert.equal(selfUpdate.state.auditRows.length, 1);
  assert.equal(selfUpdate.state.auditRows[0][6], 'denied');
});

test('[UNIT/MOCK] role update leaves a revoked org_admin role untouched when updating allowlisted roles', async () => {
  const harness = createAssignmentHarness({
    existingTargetMembership: {
      status: 'active',
      roles: [
        { code: 'org_admin', status: 'revoked' },
        { code: 'learner', status: 'active' },
      ],
    },
  });
  const result = await harness.service.updateMemberRoles({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20',
    payload: { roles: ['mentor'], reason: 'Update assignable role only.' }, requestId: REQUEST_ID,
  });
  assert.deepEqual(result.data, { membershipId: '20', roles: ['mentor'] });
  assert.equal(harness.state.roles.find((row) => row.org_membership_id === 20 && row.role_code === 'org_admin')?.status, 'revoked');
  assert.equal(harness.state.roles.find((row) => row.org_membership_id === 20 && row.role_code === 'mentor')?.status, 'active');
  assert.equal(harness.state.roles.find((row) => row.org_membership_id === 20 && row.role_code === 'learner')?.status, 'revoked');
});

test('[UNIT/MOCK] unauthorized actor is rejected before exact target lookup', async () => {
  const { state, service } = createAssignmentHarness({ actorRoles: ['instructor'] });
  await assert.rejects(
    service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: validPayload }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.equal(state.sql.some((entry) => entry.sql.startsWith('SELECT id FROM users WHERE email_normalized = ?')), false);
  assert.equal(state.auditRows.length, 0);
  assert.equal(state.memberships.length, 1);
});

test('[UNIT/MOCK] suspended organization and non-member scope fail closed before target lookup', async () => {
  const suspended = createAssignmentHarness({ orgStatus: 'suspended' });
  await assert.rejects(
    suspended.service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: validPayload }),
    (error) => error instanceof AppError && error.code === 'ORG_SUSPENDED',
  );
  assert.equal(suspended.state.sql.some((entry) => entry.sql.startsWith('SELECT id FROM users WHERE email_normalized = ?')), false);

  const nonMember = createAssignmentHarness({ actorHasMembership: false });
  await assert.rejects(
    nonMember.service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: validPayload }),
    (error) => error instanceof AppError && error.statusCode === 404,
  );
  assert.equal(nonMember.state.sql.some((entry) => entry.sql.startsWith('SELECT id FROM users WHERE email_normalized = ?')), false);
});

test('[UNIT/MOCK] forbidden role is audited after live Org Admin authorization, without looking up the target', async () => {
  const { state, service } = createAssignmentHarness();
  await assert.rejects(
    service.assignMember({
      authContext: { userId: 1, tokenVersion: '4' },
      organizationPublicId: ORG_PUBLIC_ID,
      payload: { ...validPayload, roles: ['ORG_ADMIN'] },
      requestId: REQUEST_ID,
    }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.equal(state.sql.some((entry) => entry.sql.startsWith('SELECT id FROM users WHERE email_normalized = ?')), false);
  assert.equal(state.auditRows.length, 1);
  assert.equal(state.auditRows[0][6], 'denied');
  assert.equal(state.commits, 1);
});

test('[UNIT/MOCK] unverified target is masked as 404 and leaves membership/role/audit state unchanged', async () => {
  const { state, service } = createAssignmentHarness({ targetVerified: false });
  await assert.rejects(
    service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: validPayload }),
    (error) => error instanceof AppError && error.statusCode === 404,
  );
  assert.equal(state.memberships.length, 1);
  assert.equal(state.roles.length, 1);
  assert.equal(state.auditRows.length, 0);
});

test('[UNIT/MOCK] an existing member can receive the approved Instructor plus Mentor combination', async () => {
  const { state, service } = createAssignmentHarness({
    existingTargetMembership: {
      status: 'active',
      roles: [{ code: 'instructor', status: 'active' }],
    },
  });
  const result = await service.assignMember({
    authContext: { userId: 1, tokenVersion: '4' },
    organizationPublicId: ORG_PUBLIC_ID,
    payload: { ...validPayload, roles: ['MENTOR'] },
    requestId: REQUEST_ID,
  });
  assert.equal(result.statusCode, 200);
  assert.equal(state.roles.find((row) => row.org_membership_id === 20 && row.role_code === 'mentor')?.status, 'active');
  assert.equal(state.memberships.find((row) => row.id === 20)?.permission_version, '4');
  assert.equal(state.auditRows.length, 1);
});

test('[UNIT/MOCK] an already active requested role returns 409 without a second audit or mutation', async () => {
  const { state, service } = createAssignmentHarness({
    existingTargetMembership: {
      status: 'active',
      roles: [{ code: 'learner', status: 'active' }],
    },
  });
  await assert.rejects(
    service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: validPayload }),
    (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'DUPLICATE_MEMBERSHIP',
  );
  assert.equal(state.memberships.find((row) => row.id === 20)?.permission_version, '3');
  assert.equal(state.auditRows.length, 0);
  assert.equal(state.commits, 0);
});

test('[UNIT/MOCK] reactivating a revoked membership does not restore stale roles outside the new assignment', async () => {
  const { state, service } = createAssignmentHarness({
    existingTargetMembership: {
      status: 'revoked',
      roles: [
        { code: 'instructor', status: 'active' },
        { code: 'mentor', status: 'revoked' },
      ],
    },
  });
  const result = await service.assignMember({
    authContext: { userId: 1, tokenVersion: '4' },
    organizationPublicId: ORG_PUBLIC_ID,
    payload: { ...validPayload, roles: ['MENTOR'] },
    requestId: REQUEST_ID,
  });
  assert.equal(result.statusCode, 200);
  assert.equal(state.memberships.find((row) => row.id === 20)?.status, 'active');
  assert.equal(state.memberships.find((row) => row.id === 20)?.permission_version, '4');
  assert.equal(state.roles.find((row) => row.id === 40)?.status, 'revoked');
  assert.equal(state.roles.find((row) => row.id === 41)?.status, 'active');
  assert.equal(state.auditRows.length, 1);
});

test('[UNIT/MOCK] self-assignment is denied with an audit after authorization recheck', async () => {
  const { state, service } = createAssignmentHarness({ targetSelf: true });
  const selfPayload = { ...validPayload, email: 'admin@example.test' };
  await assert.rejects(
    service.assignMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, payload: selfPayload, requestId: REQUEST_ID }),
    (error) => error instanceof AppError && error.code === 'SELF_ASSIGNMENT_FORBIDDEN',
  );
  assert.equal(state.auditRows.length, 1);
  assert.equal(state.auditRows[0][6], 'denied');
  assert.equal(state.memberships.length, 1);
});

test('[UNIT/MOCK] atomically revokes organization access while preserving account state', async () => {
  const { state, service } = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] },
  });
  state.memberships.push({ id: 99, user_id: 2, organization_id: 4, status: 'active', permission_version: '2' });
  state.roles.push({ id: 98, org_membership_id: 99, role_code: 'learner', status: 'active' });
  state.shares.push({ id: 97, org_membership_id: 99, share_status: 'active' });
  state.consents.push({ id: 96, owner_user_id: 2, grantee_user_id: 1, org_scope_id: null, status: 'active' });
  state.consents.push({ id: 95, owner_user_id: 2, grantee_user_id: 1, org_scope_id: 4, status: 'active' });
  state.cases.push({ id: 94, organization_id: 4, assigned_handler_user_id: 2, status: 'assigned' });
  state.proposals.push({ id: 93, organization_id: 4, owner_user_id: 2 });
  state.cohorts.push({ id: 92, org_membership_id: 99, status: 'active' });
  state.instructorAssignments.push({ id: 91, org_membership_id: 99, status: 'active' });
  const result = await service.revokeMember({
    authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID,
    membershipId: '20', payload: { reason: 'Membership ended by organization policy.' }, requestId: REQUEST_ID,
  });
  assert.deepEqual(result.data, {
    organizationId: ORG_PUBLIC_ID,
    membershipId: '20',
    membershipStatus: 'revoked',
    invalidatedShares: 1,
    revokedOrgConsents: 1,
    unassignedCases: 1,
    returnedProposalsToQueue: 1,
    transferredGroups: 0,
    archivedGroups: 0,
  });
  assert.equal(state.memberships.find((row) => row.id === 20)?.status, 'revoked');
  assert.equal(state.memberships.find((row) => row.id === 20)?.permission_version, '4');
  assert.equal(state.roles.find((row) => row.id === 40)?.status, 'revoked');
  assert.equal(state.memberships.find((row) => row.id === 10)?.status, 'active');
  assert.equal(state.shares.find((row) => row.id === 51)?.share_status, 'revoked');
  assert.equal(state.consents.find((row) => row.id === 52)?.status, 'revoked');
  assert.equal(state.cases.find((row) => row.id === 53)?.assigned_handler_user_id, null);
  assert.equal(state.proposals.find((row) => row.id === 54)?.owner_user_id, null);
  assert.equal(state.cohorts.find((row) => row.id === 55)?.status, 'revoked');
  assert.equal(state.instructorAssignments.find((row) => row.id === 56)?.status, 'revoked');
  assert.equal(state.groupMemberships[0].status, 'removed');
  // Other-org and personal data remain intact.
  assert.equal(state.memberships.find((row) => row.id === 99)?.status, 'active');
  assert.equal(state.roles.find((row) => row.id === 98)?.status, 'active');
  assert.equal(state.shares.find((row) => row.id === 97)?.share_status, 'active');
  assert.equal(state.consents.find((row) => row.id === 96)?.status, 'active');
  assert.equal(state.consents.find((row) => row.id === 95)?.status, 'active');
  assert.equal(state.cases.find((row) => row.id === 94)?.assigned_handler_user_id, 2);
  assert.equal(state.proposals.find((row) => row.id === 93)?.owner_user_id, 2);
  assert.equal(state.cohorts.find((row) => row.id === 92)?.status, 'active');
  assert.equal(state.instructorAssignments.find((row) => row.id === 91)?.status, 'active');
  // Account-level identity and sessions are preserved (Option R1 != account closure).
  const targetUser = state.users.find((row) => row.id === 2);
  assert.equal(targetUser?.status, 'active');
  assert.equal(targetUser?.token_version, '1');
  assert.equal(state.sql.some((entry) => /^(UPDATE|DELETE)\s+(FROM\s+)?(users|auth_sessions)\b/iu.test(entry.sql)), false);
  assert.equal(state.sql.some((entry) => entry.sql.startsWith('INSERT INTO case_status_history')), true);
  // Only this organization's internal groups are left.
  const groupLock = state.sql.find((entry) => entry.sql.startsWith('SELECT gm.id AS membership_id'));
  assert.match(groupLock.sql, /sg\.organization_id\s*=\s*\?/u);
  assert.deepEqual(groupLock.params.map(String), ['2', '3']);
  assert.equal(state.auditRows.length, 1);
  assert.equal(state.auditRows[0][3], 'ORG_MEMBER_MEMBERSHIP_REVOKED');
  const orgLock = state.sql.findIndex((entry) => entry.sql.endsWith('FOR UPDATE') && entry.sql.includes('FROM organizations'));
  const userLock = state.sql.findIndex((entry) => entry.sql.includes('FROM users WHERE id IN') && entry.sql.endsWith('FOR SHARE'));
  const membershipLock = state.sql.findIndex((entry) => entry.sql.includes('FROM org_memberships WHERE organization_id = ? ORDER BY id ASC FOR UPDATE'));
  const roleLock = state.sql.findIndex((entry) => entry.sql.includes('FROM membership_roles') && entry.sql.endsWith('FOR UPDATE'));
  const auditInsert = state.sql.findIndex((entry) => entry.sql.startsWith('INSERT INTO audit_logs'));
  assert.ok(orgLock < userLock && userLock < membershipLock && membershipLock < roleLock && roleLock < auditInsert);
});

test('[UNIT/MOCK] rejects self-revocation and duplicate revocation without partial side effects', async () => {
  const self = createAssignmentHarness({ existingTargetMembership: { status: 'active', roles: [{ code: 'org_admin', status: 'active' }] } });
  await assert.rejects(
    self.service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '10', payload: { reason: 'Leaving.' } }),
    (error) => error instanceof AppError && error.statusCode === 403 && error.code === 'SELF_REVOCATION_FORBIDDEN',
  );
  const lastAdmin = createAssignmentHarness();
  await assert.rejects(
    lastAdmin.service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '10', payload: { reason: 'Leaving.' } }),
    (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'LAST_ORG_ADMIN_PROTECTED',
  );
  assert.equal(lastAdmin.state.memberships[0].status, 'active');
  assert.equal(lastAdmin.state.roles[0].status, 'active');
  assert.equal(lastAdmin.state.auditRows.length, 0);
  const duplicate = createAssignmentHarness({ existingTargetMembership: { status: 'revoked', roles: [] } });
  await assert.rejects(
    duplicate.service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20', payload: { reason: 'Already left.' } }),
    (error) => error instanceof AppError && error.statusCode === 409 && error.code === 'MEMBERSHIP_ALREADY_REVOKED',
  );
  assert.equal(duplicate.state.auditRows.length, 0);
  assert.equal(duplicate.state.shares[0].share_status, 'active');
});

test('[UNIT/MOCK] masks cross-organization membership ids and rolls back when the audit insert fails', async () => {
  const crossOrg = createAssignmentHarness({ existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] } });
  crossOrg.state.memberships.find((row) => row.id === 20).organization_id = 4;
  await assert.rejects(
    crossOrg.service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20', payload: { reason: 'Cross-organization attempt.' } }),
    (error) => error instanceof AppError && error.statusCode === 404,
  );
  assert.equal(crossOrg.state.shares[0].share_status, 'active');

  const failedAudit = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'learner', status: 'active' }] },
    auditWriter: { async record() { throw new Error('audit unavailable'); } },
  });
  await assert.rejects(
    failedAudit.service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20', payload: { reason: 'Audit failure rollback.' } }),
    /audit unavailable/u,
  );
  assert.equal(failedAudit.state.memberships.find((row) => row.id === 20)?.status, 'active');
  assert.equal(failedAudit.state.shares[0].share_status, 'active');
  assert.equal(failedAudit.state.cases[0].assigned_handler_user_id, 2);
  assert.equal(failedAudit.state.proposals[0].owner_user_id, 2);
  assert.equal(failedAudit.state.auditRows.length, 0);
  assert.equal(failedAudit.state.rollbacks, 1);
});

test('[UNIT/MOCK] rejects non-Org-Admin actors before resolving a target membership', async () => {
  const { state, service } = createAssignmentHarness({ actorRoles: ['instructor'], existingTargetMembership: { status: 'active', roles: [] } });
  await assert.rejects(
    service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20', payload: { reason: 'Denied.' } }),
    (error) => error instanceof AppError && error.statusCode === 403,
  );
  assert.equal(state.sql.some((entry) => entry.sql.startsWith('SELECT id, user_id FROM org_memberships WHERE id =')), false);
  assert.equal(state.memberships.find((row) => row.id === 20)?.status, 'active');
});

test('[UNIT/MOCK] route factory fails closed unless both direct-assignment limit limiters are supplied', () => {
  const shared = {
    orgAssignmentService: {
      authorizeOrgAdminForDirectAssignment: async () => ({ organizationId: '1' }),
      assignMember: async () => ({ statusCode: 201, data: {} }),
      revokeMember: async () => ({ statusCode: 200, data: {} }),
      listMembers: async () => ({ items: [], pagination: { limit: 20, offset: 0, total: 0 } }),
      updateMemberRoles: async () => ({ statusCode: 200, data: {} }),
    },
    authenticateMiddleware: (_req, _res, next) => next(),
  };
  const ipLimiter = (_req, _res, next) => next();
  const orgLimiter = (_req, _res, next) => next();
  for (const rateLimiters of [
    {},
    { directAssignmentIpLimiter: ipLimiter },
    { directAssignmentOrgLimiter: orgLimiter },
  ]) {
    assert.throws(
      () => createOrgAssignmentRouter({ ...shared, rateLimiters }),
      /approved direct-assignment/,
    );
  }
});

test('[MOCK HTTP] route requires direct-assignment limit middleware, authenticates, validates scope/body, and returns canonical success envelope', async (t) => {
  const calls = [];
  const limiter = (name) => (_req, _res, next) => { calls.push(name); next(); };
  const router = createOrgAssignmentRouter({
    orgAssignmentService: {
      async authorizeOrgAdminForDirectAssignment(input) {
        calls.push('authorize-org-admin');
        assert.equal(input.authContext.userId, 7);
        assert.equal(input.organizationPublicId, ORG_PUBLIC_ID);
        return { organizationId: '41', organizationPublicId: ORG_PUBLIC_ID };
      },
      async assignMember(input) {
        calls.push('service');
        assert.equal(input.authContext.userId, 7);
        assert.equal(input.organizationPublicId, ORG_PUBLIC_ID);
        assert.deepEqual(input.payload, validPayload);
        return { statusCode: 201, data: { membershipStatus: 'active', assignedRoles: ['LEARNER'] } };
      },
      async revokeMember(input) {
        calls.push('revoke-service');
        assert.equal(input.authContext.userId, 7);
        assert.equal(input.organizationPublicId, ORG_PUBLIC_ID);
        assert.equal(input.membershipId, '20');
        assert.deepEqual(input.payload, { reason: 'Membership ended.' });
        return { statusCode: 200, data: { membershipStatus: 'revoked' } };
      },
      async listMembers(input) { calls.push('list-service'); assert.equal(input.organizationPublicId, ORG_PUBLIC_ID); assert.equal(input.limit, 100); assert.equal(input.offset, 20); return { items: [], pagination: { limit: 100, offset: 20, total: 0 } }; },
      async updateMemberRoles(input) { calls.push('update-roles-service'); assert.equal(input.membershipId, '20'); return { statusCode: 200, data: { roles: ['learner'] } }; },
    },
    authenticateMiddleware: (req, _res, next) => {
      calls.push('authenticate');
      req.auth = { userId: 7, tokenVersion: '1' };
      req.requestId = REQUEST_ID;
      next();
    },
    rateLimiters: {
      directAssignmentIpLimiter: limiter('ip-limit'),
      directAssignmentOrgLimiter: limiter('org-limit'),
    },
    now: () => new Date('2026-12-18T12:00:00.000Z'),
  });
  const rateLimiters = {
    directAssignmentIpLimiter: limiter('ip-limit'),
    directAssignmentOrgLimiter: limiter('org-limit'),
  };
  const app = createFoundationApp({
    config: { APP_ENV: 'development', TRUST_PROXY: false, JSON_BODY_LIMIT_BYTES: 262144 },
    registerPreBodyMiddleware(apiApp) {
      apiApp.use(
        '/api/v1/orgs/:orgId/members',
        createOrgAssignmentIpPreParserMiddleware({ rateLimiters }),
      );
    },
    registerRoutes(apiApp) {
      apiApp.use('/api/v1/orgs', router);
    },
  });
  const server = http.createServer(app);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/orgs/${ORG_PUBLIC_ID}/members`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(validPayload),
  });
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.deepEqual(calls, ['ip-limit', 'authenticate', 'authorize-org-admin', 'org-limit', 'service']);
  assert.deepEqual(body.data, { membershipStatus: 'active', assignedRoles: ['LEARNER'] });
  assert.equal(body.meta.requestId, REQUEST_ID);
  calls.length = 0;
  const revokeResponse = await fetch(`http://127.0.0.1:${address.port}/api/v1/orgs/${ORG_PUBLIC_ID}/members/20`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'Membership ended.' }),
  });
  assert.equal(revokeResponse.status, 200);
  assert.deepEqual(calls, ['authenticate', 'authorize-org-admin', 'revoke-service']);
  calls.length = 0;
  const listResponse = await fetch(`http://127.0.0.1:${address.port}/api/v1/orgs/${ORG_PUBLIC_ID}/members?limit=100&offset=20`);
  assert.equal(listResponse.status, 200);
  assert.deepEqual((await listResponse.json()).pagination, { limit: 100, offset: 20, total: 0 });
  assert.deepEqual(calls, ['authenticate', 'list-service']);
  calls.length = 0;
  const updateResponse = await fetch(`http://127.0.0.1:${address.port}/api/v1/orgs/${ORG_PUBLIC_ID}/members/20/roles`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ roles: ['learner'], reason: 'Role scope updated.' }),
  });
  assert.equal(updateResponse.status, 200);
  assert.deepEqual(calls, ['authenticate', 'update-roles-service']);
});

test('[UNIT/MOCK] coordinator rechecks after resource locking, retries only retry-safe 1213 twice, never retries 1205', async () => {
  let transactions = 0;
  let policyChecks = 0;
  const gateway = {
    async withTransaction(callback) {
      transactions += 1;
      const attempt = transactions;
      return callback({ attempt });
    },
  };
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: gateway,
    auditWriter: { record: async () => {} },
    policyEvaluator: () => { policyChecks += 1; },
  });
  const result = await coordinator.runAuthorizedTransaction({
    loadContext: async (tx) => ({ user: { id: 1 }, tx }),
    resolveAuthorizedResources: async () => ({ target: 2 }),
    lockAuthorizedResources: async ({ liveContext, tx }) => ({ ...liveContext, locked: true, tx }),
    action: async ({ tx }) => {
      if (tx.attempt < 3) {
        const error = new Error('mock deadlock');
        error.errno = 1213;
        throw error;
      }
      return { ok: true };
    },
    retrySafe: true,
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(transactions, 3);
  assert.equal(policyChecks, 6);

  transactions = 0;
  await assert.rejects(
    coordinator.runAuthorizedTransaction({
      loadContext: async () => ({ user: { id: 1 } }),
      action: async () => {
        const error = new Error('mock lock timeout');
        error.errno = 1205;
        throw error;
      },
      retrySafe: true,
    }),
    (error) => error instanceof AppError && error.code === 'DB_LOCK_TIMEOUT',
  );
  assert.equal(transactions, 1);
});

test('[UNIT/MOCK] coordinator does not retry a 1213 for non-retry-safe work', async () => {
  let transactions = 0;
  const coordinator = createAuthzTransactionCoordinator({
    dbGateway: {
      async withTransaction(callback) {
        transactions += 1;
        return callback({});
      },
    },
    auditWriter: { record: async () => {} },
    policyEvaluator: () => {},
  });
  await assert.rejects(
    coordinator.runAuthorizedTransaction({
      loadContext: async () => ({ user: { id: 1 } }),
      action: async () => {
        const error = new Error('mock deadlock');
        error.errno = 1213;
        throw error;
      },
    }),
    (error) => error instanceof AppError && error.code === 'TRANSIENT_DB_DEADLOCK',
  );
  assert.equal(transactions, 1);
});

test('[UNIT/MOCK] an org admin cannot remove another org admin', async () => {
  const { service, state } = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'org_admin', status: 'active' }] },
  });
  await assert.rejects(
    () => service.revokeMember({ authContext: { userId: 1, tokenVersion: '4' }, organizationPublicId: ORG_PUBLIC_ID, membershipId: '20', payload: { reason: 'Peer removal attempt.' }, requestId: REQUEST_ID }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
  assert.equal(state.memberships.find((row) => row.id === 20)?.status, 'active');
  assert.deepEqual(state.roles.filter((row) => row.org_membership_id === 20 && row.status === 'active').map((row) => row.role_code), ['org_admin']);
});

test('self-leave excludes suspended, unverified, inactive-membership, and inactive-role org admins', async () => {
  const cases = [
    { name: 'sole admin', peer: null, allowed: false },
    { name: 'peer suspended', peer: { userStatus: 'suspended', emailVerifiedAt: new Date('2026-01-01T00:00:00Z'), membershipStatus: 'active', roleStatus: 'active' }, allowed: false },
    { name: 'peer unverified', peer: { userStatus: 'active', emailVerifiedAt: null, membershipStatus: 'active', roleStatus: 'active' }, allowed: false },
    { name: 'peer membership revoked', peer: { userStatus: 'active', emailVerifiedAt: new Date('2026-01-01T00:00:00Z'), membershipStatus: 'revoked', roleStatus: 'active' }, allowed: false },
    { name: 'peer role revoked', peer: { userStatus: 'active', emailVerifiedAt: new Date('2026-01-01T00:00:00Z'), membershipStatus: 'active', roleStatus: 'revoked' }, allowed: false },
    { name: 'peer active and verified', peer: { userStatus: 'active', emailVerifiedAt: new Date('2026-01-01T00:00:00Z'), membershipStatus: 'active', roleStatus: 'active' }, allowed: true },
  ];

  for (const scenario of cases) {
    const { service, state } = createAssignmentHarness({
      targetStatus: scenario.peer?.userStatus ?? 'active',
      targetVerified: scenario.peer ? scenario.peer.emailVerifiedAt !== null : true,
      existingTargetMembership: scenario.peer
        ? { status: scenario.peer.membershipStatus, roles: [{ code: 'org_admin', status: scenario.peer.roleStatus }] }
        : null,
    });
    const run = () => service.leaveOrganization({
      authContext: { userId: 1, tokenVersion: '4' },
      organizationPublicId: ORG_PUBLIC_ID,
      payload: { reason: `Self leave test: ${scenario.name}` },
      requestId: REQUEST_ID,
    });
    if (scenario.allowed) {
      const result = await run();
      assert.equal(result.statusCode, 200, scenario.name);
      assert.equal(state.memberships.find((row) => String(row.user_id) === '1')?.status, 'revoked', scenario.name);
    } else {
      await assert.rejects(run, (error) => error.statusCode === 409 && error.code === 'LAST_ORG_ADMIN_PROTECTED', scenario.name);
      assert.equal(state.memberships.find((row) => String(row.user_id) === '1')?.status, 'active', scenario.name);
    }
  }
});

test('setShare locks org, users, memberships, and roles in transaction and blocks invalid/cross-org targets', async () => {
  const { service, state } = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'employer', status: 'active' }] },
  });
  const granted = await service.setShare({
    authContext: { userId: 1, tokenVersion: '4' },
    organizationPublicId: ORG_PUBLIC_ID,
    membershipId: '20',
    payload: { shareCode: 'ORG_COMPARABLE_COHORT_PULSE', reason: 'Authorized share grant.' },
    requestId: REQUEST_ID,
    share: true,
  });
  assert.equal(granted.statusCode, 200);
  const lockSqls = state.sql.map((entry) => entry.sql);
  assert.ok(lockSqls.some((sql) => sql.includes('FROM organizations WHERE id = ? AND public_id = ? FOR SHARE')));
  assert.ok(lockSqls.some((sql) => sql.includes('FROM users WHERE id IN') && sql.includes('FOR SHARE')));
  assert.ok(lockSqls.some((sql) => sql.includes('FROM org_memberships WHERE id = ? FOR UPDATE')));
  assert.ok(lockSqls.some((sql) => sql.includes('FROM membership_roles') && sql.includes('FOR UPDATE')));

  // Cross-org / unknown membershipId fails closed with 404.
  await assert.rejects(
    () => service.setShare({
      authContext: { userId: 1, tokenVersion: '4' },
      organizationPublicId: ORG_PUBLIC_ID,
      membershipId: '99999',
      payload: { shareCode: 'ORG_COMPARABLE_COHORT_PULSE', reason: 'Cross-org attempt.' },
      requestId: REQUEST_ID,
      share: true,
    }),
    (error) => error.statusCode === 404 && error.code === 'RESOURCE_NOT_FOUND',
  );

  // Revoked employer role is rejected inside the locked transaction.
  const revokedEmployer = createAssignmentHarness({
    existingTargetMembership: { status: 'active', roles: [{ code: 'employer', status: 'revoked' }] },
  });
  await assert.rejects(
    () => revokedEmployer.service.setShare({
      authContext: { userId: 1, tokenVersion: '4' },
      organizationPublicId: ORG_PUBLIC_ID,
      membershipId: '20',
      payload: { shareCode: 'ORG_COMPARABLE_COHORT_PULSE', reason: 'Stale employer role.' },
      requestId: REQUEST_ID,
      share: true,
    }),
    (error) => error.statusCode === 409 && error.code === 'STATE_CONFLICT',
  );

  // Non-org-admin actor is rejected with 403.
  const nonAdmin = createAssignmentHarness({
    actorRoles: ['learner'],
    existingTargetMembership: { status: 'active', roles: [{ code: 'employer', status: 'active' }] },
  });
  await assert.rejects(
    () => nonAdmin.service.setShare({
      authContext: { userId: 1, tokenVersion: '4' },
      organizationPublicId: ORG_PUBLIC_ID,
      membershipId: '20',
      payload: { shareCode: 'ORG_COMPARABLE_COHORT_PULSE', reason: 'Unauthorized share attempt.' },
      requestId: REQUEST_ID,
      share: true,
    }),
    (error) => error.statusCode === 403 && error.code === 'FORBIDDEN',
  );
});
