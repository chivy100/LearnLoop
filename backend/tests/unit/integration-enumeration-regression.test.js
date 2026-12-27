import assert from 'node:assert/strict';
import test from 'node:test';
import { createEducationHierarchyService } from '../../src/modules/education/hierarchy.service.js';

class TestAppError extends Error {
  constructor({ statusCode = 500, code = 'INTERNAL_ERROR', message = 'Error', details = [] } = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const ORG_ID = '10';
const ORG_PUBLIC_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '1';
const COHORT_ID = '50';

function createDbFixture({ users = [], memberships = [], roles = [] }) {
  const queries = [];
  const dbGateway = {
    async withTransaction(fn) {
      return fn({
        async execute(sql, params = []) {
          const q = sql.replace(/\s+/g, ' ').trim();
          queries.push({ q, params });

          if (q.includes('FROM organizations WHERE id = ?')) {
            return [[{ id: ORG_ID, public_id: ORG_PUBLIC_ID, status: 'approved' }]];
          }
          if (q.includes('FROM organizations WHERE public_id = ?')) {
            return [[{ id: ORG_ID, public_id: ORG_PUBLIC_ID, status: 'approved' }]];
          }
          if (q.includes('FROM users WHERE id = ?') && String(params[0]) === ADMIN_ID) {
            return [[{ id: ADMIN_ID, status: 'active', email_verified_at: '2026-01-01', token_version: 1 }]];
          }
          if (q.includes('FROM org_memberships WHERE organization_id = ? AND user_id = ?') && String(params[1]) === ADMIN_ID) {
            return [[{ id: '900', organization_id: ORG_ID, user_id: ADMIN_ID, status: 'active' }]];
          }
          if (q.includes('FROM membership_roles WHERE org_membership_id = ?') && String(params[0]) === '900') {
            return [[{ role_code: 'org_admin' }]];
          }
          if (q.includes('FROM cohorts WHERE id = ?')) {
            return [[{ id: COHORT_ID, organization_id: ORG_ID, program_id: '40', code: 'C1', name: 'Cohort 1', status: 'active' }]];
          }
          if (q.includes('FROM org_memberships WHERE organization_id = ? AND user_id = ?')) {
            const match = memberships.find((m) => m.organization_id === String(params[0]) && m.user_id === String(params[1]));
            return [match ? [match] : []];
          }
          if (q.includes('FROM users WHERE id = ?')) {
            const match = users.find((u) => u.id === String(params[0]));
            return [match ? [match] : []];
          }
          if (q.includes('FROM membership_roles WHERE org_membership_id = ? AND role_code = ?')) {
            const match = roles.find((r) => r.org_membership_id === String(params[0]) && r.role_code === String(params[1]) && r.status === 'active');
            return [match ? [match] : []];
          }
          if (q.includes('FROM cohort_memberships WHERE cohort_id = ? AND user_id = ?')) {
            return [[]];
          }
          if (q.startsWith('INSERT INTO cohort_memberships')) {
            return [{ insertId: 777, affectedRows: 1 }];
          }
          if (q.includes('FROM cohort_memberships WHERE id = ?')) {
            return [[{ id: '777', cohort_id: COHORT_ID, org_membership_id: '901', user_id: '2', status: 'active', enrolled_at: '2026-01-01', revoked_at: null, created_at: '2026-01-01', updated_at: '2026-01-01' }]];
          }
          return [[]];
        },
      });
    },
  };
  const auditWriter = { async record() {} };
  const service = createEducationHierarchyService({ dbGateway, auditWriter, AppError: TestAppError });
  return { service, queries };
}

const adminAuth = { userId: ADMIN_ID, tokenVersion: 1 };

test('checks org_memberships before users so non-members cannot enumerate global user state', async () => {
  const cases = [
    { label: 'non-existent user', targetId: '999', users: [], memberships: [] },
    { label: 'suspended non-member', targetId: '200', users: [{ id: '200', status: 'suspended', email_verified_at: '2026-01-01' }], memberships: [] },
    { label: 'unverified non-member', targetId: '201', users: [{ id: '201', status: 'active', email_verified_at: null }], memberships: [] },
    { label: 'revoked org member', targetId: '202', users: [{ id: '202', status: 'suspended', email_verified_at: null }], memberships: [{ id: '902', organization_id: ORG_ID, user_id: '202', status: 'revoked' }] },
  ];

  for (const tc of cases) {
    const { service, queries } = createDbFixture({ users: tc.users, memberships: tc.memberships });
    await assert.rejects(
      () => service.addCohortMember({
        authContext: adminAuth,
        organizationId: ORG_ID,
        cohortId: COHORT_ID,
        payload: { userId: tc.targetId },
      }),
      (err) => err.statusCode === 422
        && err.code === 'VALIDATION_ERROR'
        && err.details?.[0]?.issue === 'TARGET_NOT_ACTIVE_ORG_MEMBER',
      `${tc.label} must return 422 TARGET_NOT_ACTIVE_ORG_MEMBER`,
    );
    const leakedUserQuery = queries.some(
      (entry) => entry.q.includes('FROM users WHERE id = ?') && String(entry.params[0]) === tc.targetId,
    );
    assert.equal(leakedUserQuery, false, `${tc.label} must NOT query global users table before active membership is confirmed`);
  }
});

test('still validates user active/verified/role checks for active same-org members', async () => {
  const suspended = createDbFixture({
    users: [{ id: '301', status: 'suspended', email_verified_at: '2026-01-01' }],
    memberships: [{ id: '911', organization_id: ORG_ID, user_id: '301', status: 'active' }],
  });
  await assert.rejects(
    () => suspended.service.addCohortMember({ authContext: adminAuth, organizationId: ORG_ID, cohortId: COHORT_ID, payload: { userId: '301' } }),
    (err) => err.statusCode === 422 && err.details?.[0]?.issue === 'USER_NOT_ACTIVE',
  );

  const unverified = createDbFixture({
    users: [{ id: '302', status: 'active', email_verified_at: null }],
    memberships: [{ id: '912', organization_id: ORG_ID, user_id: '302', status: 'active' }],
  });
  await assert.rejects(
    () => unverified.service.addCohortMember({ authContext: adminAuth, organizationId: ORG_ID, cohortId: COHORT_ID, payload: { userId: '302' } }),
    (err) => err.statusCode === 422 && err.details?.[0]?.issue === 'EMAIL_NOT_VERIFIED',
  );

  const missingRole = createDbFixture({
    users: [{ id: '303', status: 'active', email_verified_at: '2026-01-01' }],
    memberships: [{ id: '913', organization_id: ORG_ID, user_id: '303', status: 'active' }],
    roles: [],
  });
  await assert.rejects(
    () => missingRole.service.addCohortMember({ authContext: adminAuth, organizationId: ORG_ID, cohortId: COHORT_ID, payload: { userId: '303' } }),
    (err) => err.statusCode === 403 && err.details?.[0]?.issue === 'MISSING_ELIGIBLE_ROLE',
  );
});

test('re-adding a revoked cohort membership reactivates it while preserving row id and auditing', async () => {
  let reactivated = false;
  let insertedOrDeleted = false;
  const audits = [];
  const dbGateway = {
    async withTransaction(fn) {
      return fn({
        async execute(sql, params = []) {
          const q = sql.replace(/\s+/g, ' ').trim();
          if (q.includes('FROM organizations WHERE id = ?')) return [[{ id: ORG_ID, public_id: ORG_PUBLIC_ID, status: 'approved' }]];
          if (q.includes('FROM users WHERE id = ?') && String(params[0]) === ADMIN_ID) return [[{ id: ADMIN_ID, status: 'active', email_verified_at: '2026-01-01', token_version: 1 }]];
          if (q.includes('FROM org_memberships WHERE organization_id = ? AND user_id = ?') && String(params[1]) === ADMIN_ID) return [[{ id: '900', organization_id: ORG_ID, user_id: ADMIN_ID, status: 'active' }]];
          if (q.includes('FROM membership_roles WHERE org_membership_id = ?') && String(params[0]) === '900') return [[{ role_code: 'org_admin' }]];
          if (q.includes('FROM cohorts WHERE id = ?')) return [[{ id: COHORT_ID, organization_id: ORG_ID, program_id: '40', code: 'C1', name: 'Cohort 1', status: 'active' }]];
          if (q.includes('FROM org_memberships WHERE organization_id = ? AND user_id = ?')) return [[{ id: '920', organization_id: ORG_ID, user_id: '401', status: 'active' }]];
          if (q.includes('FROM users WHERE id = ?')) return [[{ id: '401', status: 'active', email_verified_at: '2026-01-01' }]];
          if (q.includes('FROM membership_roles WHERE org_membership_id = ? AND role_code = ?')) return [[{ role_code: 'learner' }]];
          if (q.includes('FROM cohort_memberships WHERE cohort_id = ? AND user_id = ?')) return [[{ id: '888', status: 'revoked' }]];
          if (/^UPDATE\s+cohort_memberships/i.test(q)) reactivated = true;
          if (/^(DELETE|INSERT)\s+cohort_memberships/i.test(q)) insertedOrDeleted = true;
          return [[]];
        },
      });
    },
  };
  const service = createEducationHierarchyService({ dbGateway, auditWriter: { async record(e) { audits.push(e); } }, AppError: TestAppError });
  const result = await service.addCohortMember({ authContext: adminAuth, organizationId: ORG_ID, cohortId: COHORT_ID, payload: { userId: '401' } });
  assert.equal(result.id, '888');
  assert.equal(result.status, 'active');
  assert.equal(result.reactivated, true);
  assert.equal(reactivated, true, 'revoked cohort membership must be reactivated in place');
  assert.equal(insertedOrDeleted, false, 'must not create duplicate row or delete history');
  assert.equal(audits[0]?.actionCode, 'EDU_COHORT_MEMBER_REACTIVATED');
});
