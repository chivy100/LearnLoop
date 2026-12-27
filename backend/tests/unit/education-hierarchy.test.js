import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createGlobalErrorHandler, jsonParseErrorMapper, notFoundHandler } from '../../src/http/error-handler.js';
import { createRequestIdMiddleware } from '../../src/http/middleware/request-id.js';
import { createEducationRouter } from '../../src/modules/education/education.routes.js';
import { EducationError } from '../../src/modules/education/education-errors.js';
import { assertInstructorCohortAssignmentsInTx } from '../../src/modules/education/education-authz.js';
import { createEducationHierarchyService } from '../../src/modules/education/hierarchy.service.js';
import { createFakeNotifier } from '../helpers/fake-notifier.js';

const ORG_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORG_SUSPENDED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');
const NOW_ISO = FIXED_NOW.toISOString();

function createInMemoryHierarchyStore() {
  const organizations = [
    { id: 10, public_id: ORG_A_ID, status: 'approved' },
    { id: 20, public_id: ORG_B_ID, status: 'approved' },
    { id: 30, public_id: ORG_SUSPENDED_ID, status: 'suspended' },
  ];
  const users = [
    { id: 1, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // org_admin org A
    { id: 2, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // instructor org A
    { id: 3, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // mentor org A
    { id: 4, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // learner org A
    { id: 5, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // employer org A
    { id: 6, status: 'suspended', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // inactive user
    { id: 7, status: 'active', token_version: '1', email_verified_at: null }, // unverified email
    { id: 8, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // org B only (learner + instructor)
    { id: 9, status: 'active', token_version: '1', email_verified_at: '2026-01-01T00:00:00.000Z' }, // revoked org A membership
  ];
  const orgMemberships = [
    { id: 101, organization_id: 10, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 102, organization_id: 10, user_id: 2, status: 'active', permission_version: '1', roles: ['instructor'] },
    { id: 103, organization_id: 10, user_id: 3, status: 'active', permission_version: '1', roles: ['mentor'] },
    { id: 104, organization_id: 10, user_id: 4, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 105, organization_id: 10, user_id: 5, status: 'active', permission_version: '1', roles: ['employer'] },
    { id: 106, organization_id: 10, user_id: 6, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 107, organization_id: 10, user_id: 7, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 108, organization_id: 20, user_id: 8, status: 'active', permission_version: '1', roles: ['learner', 'instructor', 'org_admin'] },
    { id: 109, organization_id: 10, user_id: 9, status: 'revoked', permission_version: '1', roles: ['learner'] },
    { id: 110, organization_id: 30, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
  ];

  const educationUnits = [];
  const programs = [];
  const cohorts = [];
  const cohortMemberships = [];
  const instructorAssignments = [];
  const auditLogs = [];
  const txOptions = [];

  let nextUnitId = 1;
  let nextProgramId = 1;
  let nextCohortId = 1;
  let nextMemberId = 1;
  let nextAssignId = 1;

  const hooks = {
    auditError: null,
    dbErrorOnSql: null,
    forceDupErrorOnSql: null,
  };

  const auditWriter = {
    async record(entry) {
      if (hooks.auditError) throw hooks.auditError;
      auditLogs.push({ ...entry, tx: undefined });
    },
  };

  async function runInTransaction(fn, opts = undefined) {
    txOptions.push(opts);
    const backup = JSON.stringify({
      educationUnits,
      programs,
      cohorts,
      cohortMemberships,
      instructorAssignments,
      auditLogs,
      nextUnitId,
      nextProgramId,
      nextCohortId,
      nextMemberId,
      nextAssignId,
    });

    const tx = {
      async execute(sql, params = []) {
        if (hooks.dbErrorOnSql && hooks.dbErrorOnSql.test(sql)) {
          throw new Error('simulated DB failure');
        }
        if (hooks.forceDupErrorOnSql && hooks.forceDupErrorOnSql.test(sql)) {
          const err = new Error('Duplicate entry');
          err.errno = 1062;
          err.code = 'ER_DUP_ENTRY';
          throw err;
        }

        // Authz queries
        if (/FROM organizations WHERE public_id = \?/i.test(sql)) {
          return [organizations.filter((o) => o.public_id === params[0])];
        }
        if (/FROM organizations WHERE id = \?/i.test(sql)) {
          return [organizations.filter((o) => String(o.id) === String(params[0]))];
        }
        if (/SELECT id, status, email_verified_at FROM users WHERE id = \?/i.test(sql)) {
          return [users.filter((u) => String(u.id) === String(params[0]))];
        }
        if (/FROM users WHERE id = \?/i.test(sql)) {
          return [users.filter((u) => String(u.id) === String(params[0]))];
        }
        if (/FROM org_memberships WHERE organization_id = \? AND user_id = \?/i.test(sql)) {
          return [orgMemberships.filter((m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]))];
        }
        if (/FROM membership_roles WHERE org_membership_id = \? AND role_code = \? AND status = 'active'/i.test(sql)) {
          const mem = orgMemberships.find((m) => String(m.id) === String(params[0]));
          return [mem && mem.roles.includes(params[1]) ? [{ role_code: params[1] }] : []];
        }
        if (/FROM membership_roles WHERE org_membership_id = \?/i.test(sql)) {
          const mem = orgMemberships.find((m) => String(m.id) === String(params[0]));
          return [(mem?.roles ?? []).map((role_code) => ({ role_code }))];
        }

        // education_units
        if (/INSERT INTO education_units/i.test(sql)) {
          const id = nextUnitId;
          nextUnitId += 1;
          educationUnits.push({
            id,
            organization_id: String(params[0]),
            code: params[1],
            name: params[2],
            status: 'active',
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          });
          return [{ insertId: id }];
        }
        if (/UPDATE education_units\s+SET status = 'archived'/i.test(sql)) {
          const row = educationUnits.find((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]));
          if (row) {
            row.status = 'archived';
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/UPDATE education_units\s+SET code = \?, name = \?/i.test(sql)) {
          const row = educationUnits.find((r) => String(r.id) === String(params[2]) && String(r.organization_id) === String(params[3]));
          if (row) {
            row.code = params[0];
            row.name = params[1];
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/FROM education_units WHERE organization_id = \? AND code = \? AND id <> \?/i.test(sql)) {
          return [educationUnits.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1] && String(r.id) !== String(params[2]))];
        }
        if (/FROM education_units WHERE organization_id = \? AND code = \?/i.test(sql)) {
          return [educationUnits.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1])];
        }
        if (/FROM education_units/i.test(sql) && /WHERE id = \? AND organization_id = \?/i.test(sql)) {
          return [educationUnits.filter((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]))];
        }
        if (/FROM education_units/i.test(sql)) {
          let rows = educationUnits.filter((r) => String(r.organization_id) === String(params[0]));
          if (/status = \?/i.test(sql)) rows = rows.filter((r) => r.status === params[1]);
          return [rows];
        }

        // programs
        if (/INSERT INTO programs/i.test(sql)) {
          const id = nextProgramId;
          nextProgramId += 1;
          programs.push({
            id,
            organization_id: String(params[0]),
            education_unit_id: params[1] === null ? null : String(params[1]),
            code: params[2],
            name: params[3],
            status: 'active',
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          });
          return [{ insertId: id }];
        }
        if (/SELECT id, name FROM programs WHERE organization_id = \? AND education_unit_id = \?/i.test(sql)) {
          return [programs.filter((p) => String(p.organization_id) === String(params[0]) && String(p.education_unit_id) === String(params[1]) && p.status !== 'archived')];
        }
        if (/SELECT id, name FROM cohorts WHERE organization_id = \? AND program_id = \?/i.test(sql)) {
          return [cohorts.filter((c) => String(c.organization_id) === String(params[0]) && String(c.program_id) === String(params[1]) && c.status !== 'archived')];
        }
        if (/UPDATE programs\s+SET status = 'archived'/i.test(sql)) {
          const row = programs.find((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]));
          if (row) {
            row.status = 'archived';
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/UPDATE programs\s+SET education_unit_id = \?/i.test(sql)) {
          const row = programs.find((r) => String(r.id) === String(params[3]) && String(r.organization_id) === String(params[4]));
          if (row) {
            row.education_unit_id = params[0] === null ? null : String(params[0]);
            row.code = params[1];
            row.name = params[2];
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/FROM programs WHERE organization_id = \? AND code = \? AND id <> \?/i.test(sql)) {
          return [programs.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1] && String(r.id) !== String(params[2]))];
        }
        if (/FROM programs WHERE organization_id = \? AND code = \?/i.test(sql)) {
          return [programs.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1])];
        }
        if (/FROM programs/i.test(sql) && /WHERE id = \? AND organization_id = \?/i.test(sql)) {
          return [programs.filter((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]))];
        }
        if (/FROM programs/i.test(sql)) {
          let rows = programs.filter((r) => String(r.organization_id) === String(params[0]));
          let idx = 1;
          if (/status = \?/i.test(sql)) {
            const st = params[idx]; idx += 1;
            rows = rows.filter((r) => r.status === st);
          }
          if (/education_unit_id = \?/i.test(sql)) {
            const uId = params[idx];
            rows = rows.filter((r) => String(r.education_unit_id) === String(uId));
          }
          return [rows];
        }

        // cohorts
        if (/INSERT INTO cohorts/i.test(sql)) {
          const id = nextCohortId;
          nextCohortId += 1;
          cohorts.push({
            id,
            organization_id: String(params[0]),
            program_id: params[1] === null ? null : String(params[1]),
            code: params[2],
            name: params[3],
            term_label: params[4],
            start_date: params[5],
            end_date: params[6],
            similarity_pool_key: params[7],
            status: params[8],
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          });
          return [{ insertId: id }];
        }
        if (/UPDATE cohorts\s+SET status = 'archived'/i.test(sql)) {
          const row = cohorts.find((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]));
          if (row) {
            row.status = 'archived';
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/UPDATE cohorts\s+SET program_id = \?/i.test(sql)) {
          const row = cohorts.find((r) => String(r.id) === String(params[8]) && String(r.organization_id) === String(params[9]));
          if (row) {
            row.program_id = params[0] === null ? null : String(params[0]);
            row.code = params[1];
            row.name = params[2];
            row.term_label = params[3];
            row.start_date = params[4];
            row.end_date = params[5];
            row.similarity_pool_key = params[6];
            row.status = params[7];
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/FROM cohorts WHERE organization_id = \? AND code = \? AND id <> \?/i.test(sql)) {
          return [cohorts.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1] && String(r.id) !== String(params[2]))];
        }
        if (/FROM cohorts WHERE organization_id = \? AND code = \?/i.test(sql)) {
          return [cohorts.filter((r) => String(r.organization_id) === String(params[0]) && r.code === params[1])];
        }
        if (/FROM cohorts/i.test(sql) && /WHERE id = \? AND organization_id = \?/i.test(sql)) {
          return [cohorts.filter((r) => String(r.id) === String(params[0]) && String(r.organization_id) === String(params[1]))];
        }
        if (/FROM cohorts/i.test(sql)) {
          let rows = cohorts.filter((r) => String(r.organization_id) === String(params[0]));
          let idx = 1;
          if (/status = \?/i.test(sql)) {
            const st = params[idx]; idx += 1;
            rows = rows.filter((r) => r.status === st);
          }
          if (/program_id = \?/i.test(sql)) {
            const pId = params[idx];
            rows = rows.filter((r) => String(r.program_id) === String(pId));
          }
          return [rows];
        }

        // cohort_memberships
        if (/INSERT INTO cohort_memberships/i.test(sql)) {
          const id = nextMemberId;
          nextMemberId += 1;
          cohortMemberships.push({
            id,
            cohort_id: String(params[0]),
            org_membership_id: String(params[1]),
            user_id: String(params[2]),
            status: 'active',
            enrolled_at: NOW_ISO,
            revoked_at: null,
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          });
          return [{ insertId: id }];
        }
        if (/UPDATE cohort_memberships\s+SET status = 'revoked'/i.test(sql)) {
          const row = cohortMemberships.find((r) => String(r.id) === String(params[0]) && String(r.cohort_id) === String(params[1]));
          if (row) {
            row.status = 'revoked';
            row.revoked_at = NOW_ISO;
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/FROM cohort_memberships\s+WHERE id = \? AND cohort_id = \?/i.test(sql)) {
          return [cohortMemberships.filter((r) => String(r.id) === String(params[0]) && String(r.cohort_id) === String(params[1]))];
        }
        if (/FROM cohort_memberships WHERE cohort_id = \? AND user_id = \?/i.test(sql)) {
          return [cohortMemberships.filter((r) => String(r.cohort_id) === String(params[0]) && String(r.user_id) === String(params[1]))];
        }
        if (/FROM cohort_memberships/i.test(sql)) {
          let rows = cohortMemberships.filter((r) => String(r.cohort_id) === String(params[0]));
          if (/status = \?/i.test(sql)) rows = rows.filter((r) => r.status === params[1]);
          return [rows];
        }

        // instructor_assignments
        if (/INSERT INTO instructor_assignments/i.test(sql)) {
          const id = nextAssignId;
          nextAssignId += 1;
          instructorAssignments.push({
            id,
            cohort_id: String(params[0]),
            org_membership_id: String(params[1]),
            user_id: String(params[2]),
            organization_id: String(params[3]),
            role_scope: params[4],
            status: 'active',
            assigned_at: NOW_ISO,
            revoked_at: null,
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          });
          return [{ insertId: id }];
        }
        if (/UPDATE instructor_assignments\s+SET status = 'revoked'/i.test(sql)) {
          const row = instructorAssignments.find(
            (r) => String(r.id) === String(params[0])
              && String(r.cohort_id) === String(params[1])
              && String(r.organization_id) === String(params[2]),
          );
          if (row) {
            row.status = 'revoked';
            row.revoked_at = NOW_ISO;
            row.updated_at = NOW_ISO;
          }
          return [{ affectedRows: row ? 1 : 0 }];
        }
        if (/FROM instructor_assignments\s+WHERE id = \? AND cohort_id = \? AND organization_id = \?/i.test(sql)) {
          return [
            instructorAssignments.filter(
              (r) => String(r.id) === String(params[0])
                && String(r.cohort_id) === String(params[1])
                && String(r.organization_id) === String(params[2]),
            ),
          ];
        }
        if (/FROM instructor_assignments WHERE cohort_id = \? AND user_id = \? AND role_scope = \?/i.test(sql)) {
          return [
            instructorAssignments.filter(
              (r) => String(r.cohort_id) === String(params[0])
                && String(r.user_id) === String(params[1])
                && r.role_scope === params[2],
            ),
          ];
        }
        if (/FROM instructor_assignments/i.test(sql) && /role_scope = 'instructor' AND status = 'active'/i.test(sql)) {
          const [orgId, userId, ...cohortIds] = params;
          return [
            instructorAssignments.filter(
              (r) => String(r.organization_id) === String(orgId)
                && String(r.user_id) === String(userId)
                && r.role_scope === 'instructor'
                && r.status === 'active'
                && cohortIds.map(String).includes(String(r.cohort_id)),
            ),
          ];
        }
        if (/FROM instructor_assignments/i.test(sql)) {
          let rows = instructorAssignments.filter(
            (r) => String(r.cohort_id) === String(params[0]) && String(r.organization_id) === String(params[1]),
          );
          let idx = 2;
          if (/status = \?/i.test(sql)) {
            const st = params[idx]; idx += 1;
            rows = rows.filter((r) => r.status === st);
          }
          if (/role_scope = \?/i.test(sql)) {
            const rs = params[idx];
            rows = rows.filter((r) => r.role_scope === rs);
          }
          return [rows];
        }

        throw new Error(`Unexpected SQL in test store: ${sql}`);
      },
    };

    try {
      return await fn(tx);
    } catch (err) {
      const snap = JSON.parse(backup);
      educationUnits.length = 0; educationUnits.push(...snap.educationUnits);
      programs.length = 0; programs.push(...snap.programs);
      cohorts.length = 0; cohorts.push(...snap.cohorts);
      cohortMemberships.length = 0; cohortMemberships.push(...snap.cohortMemberships);
      instructorAssignments.length = 0; instructorAssignments.push(...snap.instructorAssignments);
      auditLogs.length = 0; auditLogs.push(...snap.auditLogs);
      nextUnitId = snap.nextUnitId;
      nextProgramId = snap.nextProgramId;
      nextCohortId = snap.nextCohortId;
      nextMemberId = snap.nextMemberId;
      nextAssignId = snap.nextAssignId;
      throw err;
    }
  }

  return {
    runInTransaction,
    auditWriter,
    hooks,
    txOptions,
    educationUnits,
    programs,
    cohorts,
    cohortMemberships,
    instructorAssignments,
    auditLogs,
  };
}

function makeAuth(userId) {
  return { userId, tokenVersion: '1' };
}

test('Org Admin CRUD works for all 5 tables with audit hygiene and retrySafe: false', async () => {
  const store = createInMemoryHierarchyStore();
  const svc = createEducationHierarchyService({
    notifier: createFakeNotifier(),
    runInTransaction: store.runInTransaction,
    auditWriter: store.auditWriter,
    AppError: EducationError,
  });

  // Education Units
  const unit = await svc.createUnit({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    payload: { code: 'ENG-FAC', name: 'Faculty of Engineering' },
    requestId: REQUEST_ID,
  });
  assert.equal(unit.status, 'active');
  assert.equal(unit.code, 'ENG-FAC');
  assert.deepEqual(store.txOptions.at(-1), { retrySafe: false });

  const units = await svc.listUnits({ authContext: makeAuth(1), organizationId: ORG_A_ID });
  assert.equal(units.length, 1);

  const updatedUnit = await svc.updateUnit({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    unitId: unit.id,
    payload: { name: 'School of Engineering' },
    requestId: REQUEST_ID,
  });
  assert.equal(updatedUnit.name, 'School of Engineering');

  // Programs
  const program = await svc.createProgram({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    payload: { educationUnitId: unit.id, code: 'CS-BSC', name: 'BSc Computer Science' },
    requestId: REQUEST_ID,
  });
  assert.equal(program.educationUnitId, unit.id);
  const programs = await svc.listPrograms({ authContext: makeAuth(1), organizationId: ORG_A_ID, query: { educationUnitId: unit.id } });
  assert.equal(programs.length, 1);

  const updatedProgram = await svc.updateProgram({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    programId: program.id,
    payload: { name: 'BSc Computer Science Honors' },
    requestId: REQUEST_ID,
  });
  assert.equal(updatedProgram.name, 'BSc Computer Science Honors');

  // Cohorts
  const cohort = await svc.createCohort({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    payload: {
      programId: program.id,
      code: 'CS-2026-F',
      name: 'Cohort Fall 2026',
      termLabel: 'Fall 2026',
      startDate: '2026-09-01',
      endDate: '2026-12-20',
      similarityPoolKey: 'pool-cs-2026',
      status: 'planned',
    },
    requestId: REQUEST_ID,
  });
  assert.equal(cohort.status, 'planned');
  assert.equal(cohort.startDate, '2026-09-01');
  assert.equal(cohort.endDate, '2026-12-20');

  const updatedCohort = await svc.updateCohort({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    payload: { status: 'active' },
    requestId: REQUEST_ID,
  });
  assert.equal(updatedCohort.status, 'active');
  assert.equal((await svc.listCohorts({ authContext: makeAuth(1), organizationId: ORG_A_ID })).length, 1);

  // Cohort Memberships
  const member = await svc.addCohortMember({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    payload: { userId: 4 },
    requestId: REQUEST_ID,
  });
  assert.equal(member.status, 'active');
  assert.equal((await svc.listCohortMembers({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id })).length, 1);

  const revokedMember = await svc.revokeCohortMember({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    membershipId: member.id,
    requestId: REQUEST_ID,
  });
  assert.equal(revokedMember.status, 'revoked');
  // History preserved (soft revoke, no hard delete)
  assert.equal(store.cohortMemberships.length, 1);
  assert.ok(store.cohortMemberships[0].revoked_at);
  await assert.rejects(
    () => svc.revokeCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, membershipId: member.id }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  // Instructor Assignments (instructor & mentor)
  const instrAssign = await svc.addInstructorAssignment({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    payload: { userId: 2, roleScope: 'instructor' },
    requestId: REQUEST_ID,
  });
  const mentorAssign = await svc.addInstructorAssignment({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    payload: { userId: 3, roleScope: 'mentor' },
    requestId: REQUEST_ID,
  });
  assert.equal(instrAssign.roleScope, 'instructor');
  assert.equal(mentorAssign.roleScope, 'mentor');
  assert.equal((await svc.listCohortInstructors({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id })).length, 2);

  // Active instructor passes assertInstructorCohortAssignmentsInTx
  await store.runInTransaction((tx) => assertInstructorCohortAssignmentsInTx({
    tx,
    organizationId: '10',
    actorUserId: '2',
    cohortIds: [cohort.id],
  }));

  // Revoke instructor assignment cuts cohort access & preserves row history
  const revokedInstr = await svc.revokeInstructorAssignment({
    authContext: makeAuth(1),
    organizationId: ORG_A_ID,
    cohortId: cohort.id,
    assignmentId: instrAssign.id,
    requestId: REQUEST_ID,
  });
  assert.equal(revokedInstr.status, 'revoked');
  assert.equal(store.instructorAssignments.length, 2);
  assert.ok(store.instructorAssignments[0].revoked_at);

  await assert.rejects(
    () => store.runInTransaction((tx) => assertInstructorCohortAssignmentsInTx({
      tx,
      organizationId: '10',
      actorUserId: '2',
      cohortIds: [cohort.id],
    })),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Re-revoke rejected 409
  await assert.rejects(
    () => svc.revokeInstructorAssignment({
      authContext: makeAuth(1),
      organizationId: ORG_A_ID,
      cohortId: cohort.id,
      assignmentId: instrAssign.id,
    }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  // Archive cohort, program, unit; history preserved; re-archive & updates blocked 409
  assert.equal((await svc.archiveCohort({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id })).status, 'archived');
  assert.equal((await svc.archiveProgram({ authContext: makeAuth(1), organizationId: ORG_A_ID, programId: program.id })).status, 'archived');
  assert.equal((await svc.archiveUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, unitId: unit.id })).status, 'archived');

  await assert.rejects(
    () => svc.archiveCohort({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  await assert.rejects(
    () => svc.archiveProgram({ authContext: makeAuth(1), organizationId: ORG_A_ID, programId: program.id }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  await assert.rejects(
    () => svc.archiveUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, unitId: unit.id }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  await assert.rejects(
    () => svc.updateUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, unitId: unit.id, payload: { name: 'Nope' } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  await assert.rejects(
    () => svc.updateProgram({ authContext: makeAuth(1), organizationId: ORG_A_ID, programId: program.id, payload: { name: 'Nope' } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  await assert.rejects(
    () => svc.updateCohort({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { name: 'Nope' } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );
  assert.equal(store.educationUnits.length, 1);
  assert.equal(store.programs.length, 1);
  assert.equal(store.cohorts.length, 1);

  // Audit hygiene: generic reasonText: null and zero free-text fields
  assert.ok(store.auditLogs.length >= 12);
  for (const log of store.auditLogs) {
    assert.equal(log.reasonText, null);
    assert.equal(log.outcome, 'success');
    const metaStr = JSON.stringify(log.metadata ?? {});
    assert.equal(/Faculty|School|Computer Science|Cohort Fall|Fall 2026/i.test(metaStr), false);
  }
});

test('enforces org_admin authz, ORG_SUSPENDED, cross-org 404, eligibility, validation, duplicates, and rollback', async () => {
  const store = createInMemoryHierarchyStore();
  const svc = createEducationHierarchyService({
    notifier: createFakeNotifier(),
    runInTransaction: store.runInTransaction,
    auditWriter: store.auditWriter,
    AppError: EducationError,
  });

  // Non-org_admin rejected 403
  for (const userId of [2, 3, 4, 5]) {
    await assert.rejects(
      () => svc.listUnits({ authContext: makeAuth(userId), organizationId: ORG_A_ID }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      () => svc.createUnit({ authContext: makeAuth(userId), organizationId: ORG_A_ID, payload: { code: 'U1', name: 'Unit 1' } }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
  }

  // ORG_SUSPENDED rejected 403
  await assert.rejects(
    () => svc.listUnits({ authContext: makeAuth(1), organizationId: ORG_SUSPENDED_ID }),
    (err) => err.statusCode === 403 && err.code === 'ORG_SUSPENDED',
  );
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_SUSPENDED_ID, payload: { code: 'U1', name: 'Unit 1' } }),
    (err) => err.statusCode === 403 && err.code === 'ORG_SUSPENDED',
  );

  // Cross-org access masked as 404
  await assert.rejects(
    () => svc.listUnits({ authContext: makeAuth(1), organizationId: ORG_B_ID }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );
  await assert.rejects(
    () => svc.listUnits({ authContext: makeAuth(1), organizationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );

  // Unknown payload keys rejected 422
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'U1', name: 'Unit 1', extraField: true } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );

  // Calendar date validation
  await assert.rejects(
    () => svc.createCohort({
      authContext: makeAuth(1),
      organizationId: ORG_A_ID,
      payload: { code: 'C-BAD-1', name: 'Bad', termLabel: 'T1', startDate: '2026-02-30', endDate: '2026-03-01' },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => svc.createCohort({
      authContext: makeAuth(1),
      organizationId: ORG_A_ID,
      payload: { code: 'C-BAD-2', name: 'Bad', termLabel: 'T1', startDate: '2026-05-10', endDate: '2026-05-09' },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );

  // Seed cross-org unit/program in Org B and verify Org A cannot reference them
  const unitB = await svc.createUnit({ authContext: makeAuth(8), organizationId: ORG_B_ID, payload: { code: 'UB', name: 'Unit B' } });
  await assert.rejects(
    () => svc.createProgram({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { educationUnitId: unitB.id, code: 'P1', name: 'Prog 1' } }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );

  // Archived unit cannot be linked to new program
  const unitA = await svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'UA', name: 'Unit A' } });
  await svc.archiveUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, unitId: unitA.id });
  await assert.rejects(
    () => svc.createProgram({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { educationUnitId: unitA.id, code: 'P-ARCH', name: 'Prog Arch' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );

  // Duplicate code mapped to 409 (pre-check and MySQL 1062)
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'UA', name: 'Dup' } }),
    (err) => err.statusCode === 409 && err.code === 'DUPLICATE_RESOURCE',
  );
  store.hooks.forceDupErrorOnSql = /INSERT INTO education_units/i;
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'UA-RACE', name: 'Race' } }),
    (err) => err.statusCode === 409 && err.code === 'DUPLICATE_RESOURCE',
  );
  store.hooks.forceDupErrorOnSql = null;

  // Cohort eligibility checks
  const cohort = await svc.createCohort({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'CA', name: 'Cohort A', termLabel: 'T1' } });
  // Inactive user
  await assert.rejects(
    () => svc.addCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 6 } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  // Unverified email
  await assert.rejects(
    () => svc.addCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 7 } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  // Cross-org user (no active membership in Org A)
  await assert.rejects(
    () => svc.addCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 8 } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  // Revoked org membership
  await assert.rejects(
    () => svc.addCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 9 } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  // Ineligible role (instructor cannot enroll as learner)
  await assert.rejects(
    () => svc.addCohortMember({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 2 } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  // Instructor eligibility: cross-org user rejected, learner rejected, mentor cannot be assigned as 'instructor'
  await assert.rejects(
    () => svc.addInstructorAssignment({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 8, roleScope: 'instructor' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => svc.addInstructorAssignment({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 4, roleScope: 'instructor' } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => svc.addInstructorAssignment({ authContext: makeAuth(1), organizationId: ORG_A_ID, cohortId: cohort.id, payload: { userId: 3, roleScope: 'instructor' } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Audit failure rolls back transaction completely
  const unitCountBefore = store.educationUnits.length;
  store.hooks.auditError = new Error('audit sink down');
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'ROLLBACK-U', name: 'RB' } }),
    /audit sink down/,
  );
  assert.equal(store.educationUnits.length, unitCountBefore);
  store.hooks.auditError = null;

  // Missing auditWriter fails closed and rolls back
  const noAuditSvc = createEducationHierarchyService({
    notifier: createFakeNotifier(),
    runInTransaction: store.runInTransaction,
    auditWriter: null,
    AppError: EducationError,
  });
  await assert.rejects(
    () => noAuditSvc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'NO-AUDIT', name: 'NA' } }),
    (err) => err.statusCode === 500 && err.code === 'INTERNAL_ERROR',
  );
  assert.equal(store.educationUnits.length, unitCountBefore);

  // DB error rolls back transaction
  store.hooks.dbErrorOnSql = /INSERT INTO education_units/i;
  await assert.rejects(
    () => svc.createUnit({ authContext: makeAuth(1), organizationId: ORG_A_ID, payload: { code: 'DB-FAIL', name: 'DF' } }),
    /simulated DB failure/,
  );
  assert.equal(store.educationUnits.length, unitCountBefore);
  store.hooks.dbErrorOnSql = null;
});

test('Express 5 HTTP routes serve all 18 endpoints end-to-end', async (t) => {
  const store = createInMemoryHierarchyStore();
  const hierarchyService = createEducationHierarchyService({
    notifier: createFakeNotifier(),
    runInTransaction: store.runInTransaction,
    auditWriter: store.auditWriter,
    AppError,
  });

  const noop = async () => ({});
  const app = express();
  app.use(createRequestIdMiddleware({ trustProxy: false }));
  app.use(express.json());
  app.use(jsonParseErrorMapper);
  app.use('/api/v1/orgs', createEducationRouter({
    analyticsService: { getReport: noop, getTopics: noop, persistProposalSnapshot: noop },
    proposalsService: { list: noop, getById: noop, create: noop, transition: noop },
    yswdService: { list: noop, create: noop, update: noop },
    hierarchyService,
    authenticateMiddleware: (req, _res, next) => {
      const userId = req.headers['x-test-user-id'];
      if (!userId) return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Auth required' }));
      req.auth = { userId: String(userId), tokenVersion: '1' };
      return next();
    },
    now: () => FIXED_NOW,
  }));
  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger: { debug() {}, info() {}, warn() {}, error() {} } }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { userId = '1', body = undefined } = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'x-test-user-id': userId,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        Connection: 'close',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  };

  // Non-admin 403
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/units`, { userId: '2' })).status, 403);

  // Units
  const uRes = await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/units`, { body: { code: 'ENG', name: 'Engineering' } });
  assert.equal(uRes.status, 201);
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/units`)).json.data.length, 1);
  assert.equal((await call('PATCH', `/api/v1/orgs/${ORG_A_ID}/education/units/${uRes.json.data.id}`, { body: { name: 'Eng Dept' } })).status, 200);

  // Programs
  const pRes = await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/programs`, { body: { educationUnitId: uRes.json.data.id, code: 'SE', name: 'Software Eng' } });
  assert.equal(pRes.status, 201);
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/programs`)).json.data.length, 1);
  assert.equal((await call('PATCH', `/api/v1/orgs/${ORG_A_ID}/education/programs/${pRes.json.data.id}`, { body: { name: 'SE BSc' } })).status, 200);

  // Cohorts
  const cRes = await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts`, { body: { programId: pRes.json.data.id, code: 'SE-26', name: 'SE 2026', termLabel: '2026-S1' } });
  assert.equal(cRes.status, 201);
  const cohortId = cRes.json.data.id;
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/cohorts`)).json.data.length, 1);
  assert.equal((await call('PATCH', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}`, { body: { termLabel: '2026-S2' } })).status, 200);

  // Memberships
  const mRes = await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/members`, { body: { userId: 4 } });
  assert.equal(mRes.status, 201);
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/members`)).json.data.length, 1);
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/members/${mRes.json.data.id}/revoke`)).status, 200);

  // Instructors
  const iRes = await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/instructors`, { body: { userId: 2, roleScope: 'instructor' } });
  assert.equal(iRes.status, 201);
  assert.equal((await call('GET', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/instructors`)).json.data.length, 1);
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/instructors/${iRes.json.data.id}/revoke`)).status, 200);

  // Archive
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/cohorts/${cohortId}/archive`)).status, 200);
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/programs/${pRes.json.data.id}/archive`)).status, 200);
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/units/${uRes.json.data.id}/archive`)).status, 200);
  assert.equal((await call('POST', `/api/v1/orgs/${ORG_A_ID}/education/units/${uRes.json.data.id}/archive`)).status, 409);
});

test('something still in use cannot be archived, and comes back only under an active parent', async () => {
  const store = createInMemoryHierarchyStore();
  const svc = createEducationHierarchyService({ notifier: createFakeNotifier(), runInTransaction: store.runInTransaction, auditWriter: store.auditWriter, AppError: EducationError });
  const base = { authContext: makeAuth(1), organizationId: ORG_A_ID, requestId: REQUEST_ID };
  const unit = await svc.createUnit({ ...base, payload: { code: 'U-IN-USE', name: 'Unit in use' } });
  const program = await svc.createProgram({ ...base, payload: { educationUnitId: unit.id, code: 'P-IN-USE', name: 'Program in use' } });
  await assert.rejects(
    () => svc.archiveUnit({ ...base, unitId: unit.id }),
    (err) => err.statusCode === 409 && err.code === 'HIERARCHY_IN_USE' && err.details.some((d) => d.message === 'Program in use'),
  );
  await svc.archiveProgram({ ...base, programId: program.id });
  await svc.archiveUnit({ ...base, unitId: unit.id });
  await assert.rejects(
    () => svc.restoreProgram({ ...base, programId: program.id }),
    (err) => err.statusCode === 422 && err.details?.[0]?.issue === 'INACTIVE_PARENT',
  );
});
