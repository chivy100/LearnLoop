import assert from 'node:assert/strict';
import test from 'node:test';
import { educationRepository } from '../../src/modules/education/education.repository.js';
import {
  YSWD_STATES,
  createYswdService,
} from '../../src/modules/education/yswd.service.js';

function createFakeYswdDb({ failAudit = false } = {}) {
  const orgs = [{ id: 10, status: 'approved' }];
  const users = [
    { id: 1, status: 'active', token_version: '1' },
    { id: 2, status: 'active', token_version: '1' },
    { id: 3, status: 'active', token_version: '1' },
    { id: 4, status: 'active', token_version: '1' },
  ];
  const memberships = [
    { id: 101, organization_id: 10, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 102, organization_id: 10, user_id: 2, status: 'active', permission_version: '1', roles: ['instructor'] },
    { id: 103, organization_id: 10, user_id: 3, status: 'active', permission_version: '1', roles: ['employer'] },
    { id: 104, organization_id: 10, user_id: 4, status: 'active', permission_version: '1', roles: ['learner'] },
  ];
  const instructorAssignments = [{ organization_id: 10, user_id: 2, cohort_id: 50, role_scope: 'instructor', status: 'active' }];
  const cohorts = [
    { id: 50, organization_id: 10 },
    { id: 51, organization_id: 10 },
    { id: 99, organization_id: 99 },
  ];
  const proposals = [
    { id: 7, organization_id: 10, cohort_id: 50, status: 'in_progress' },
    { id: 8, organization_id: 99, cohort_id: 99 },
    { id: 9, organization_id: 10, cohort_id: 51 },
    { id: 10, organization_id: 10, cohort_id: null },
  ];
  const items = [];
  const auditLogs = [];
  const executedQueries = [];

  const auditWriter = {
    async record(entry) {
      if (failAudit) throw new Error('audit failure');
      auditLogs.push({ ...entry, tx: undefined });
    },
  };

  const dbGateway = {
    async withTransaction(fn) {
      const snap = JSON.stringify(items);
      const aLen = auditLogs.length;

      const tx = {
        async execute(sql, params = []) {
          executedQueries.push({ sql, params });
          if (/user_notifications/i.test(sql)) return [/^\s*SELECT/i.test(sql) ? [] : { affectedRows: 1 }];
          if (/SELECT om\.user_id FROM org_memberships om/i.test(sql)) return [[{ user_id: 4 }]];
          if (/FROM organizations WHERE id = \?/i.test(sql)) {
            return [orgs.filter((o) => String(o.id) === String(params[0]))];
          }
          if (/FROM users WHERE id = \?/i.test(sql)) {
            return [users.filter((u) => String(u.id) === String(params[0]))];
          }
          if (/FROM org_memberships WHERE organization_id = \? AND user_id = \?/i.test(sql)) {
            return [memberships.filter((m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]))];
          }
          if (/FROM membership_roles WHERE org_membership_id = \?/i.test(sql)) {
            const mem = memberships.find((m) => String(m.id) === String(params[0]));
            return [(mem?.roles ?? []).map((role_code) => ({ role_code }))];
          }
          if (/FROM instructor_assignments/i.test(sql)) {
            const [orgId, userId, ...cohortIds] = params;
            return [
              instructorAssignments.filter(
                (a) => String(a.organization_id) === String(orgId)
                  && String(a.user_id) === String(userId)
                  && cohortIds.map(String).includes(String(a.cohort_id)),
              ),
            ];
          }
          if (/FROM cohorts WHERE id = \? AND organization_id = \?/i.test(sql)) {
            return [cohorts.filter((c) => String(c.id) === String(params[0]) && String(c.organization_id) === String(params[1]))];
          }
          if (/FROM improvement_proposals WHERE id = \? AND organization_id = \?/i.test(sql)) {
            return [proposals.filter((p) => String(p.id) === String(params[0]) && String(p.organization_id) === String(params[1]))];
          }
          if (/INSERT INTO you_said_we_did_items/i.test(sql)) {
            const id = items.length + 1;
            items.push({
              id,
              organization_id: params[0],
              cohort_id: params[1],
              improvement_proposal_id: params[2],
              summary_headline: params[3],
              status: params[4],
              action_or_reason: params[5],
              published_by_user_id: params[6],
              updated_by_user_id: params[7],
              published_at: '2026-12-22T00:00:00.000Z',
              updated_at: '2026-12-22T00:00:00.000Z',
            });
            return [{ insertId: id }];
          }
          if (/UPDATE you_said_we_did_items/i.test(sql)) {
            const row = items.find((i) => String(i.id) === String(params[6]) && String(i.organization_id) === String(params[7]));
            if (row) {
              row.cohort_id = params[0];
              row.improvement_proposal_id = params[1];
              row.summary_headline = params[2];
              row.status = params[3];
              row.action_or_reason = params[4];
              row.updated_by_user_id = params[5];
            }
            return [{ affectedRows: row ? 1 : 0 }];
          }
          if (/FROM you_said_we_did_items/i.test(sql)) {
            if (/WHERE id = \? AND organization_id = \?/i.test(sql)) {
              return [items.filter((i) => String(i.id) === String(params[0]) && String(i.organization_id) === String(params[1]))];
            }
            return [items.filter((i) => String(i.organization_id) === String(params[0]))];
          }
          throw new Error(`Unexpected SQL: ${sql}`);
        },
      };

      try {
        return await fn(tx);
      } catch (err) {
        items.length = 0;
        items.push(...JSON.parse(snap));
        auditLogs.length = aLen;
        throw err;
      }
    },
  };

  return { dbGateway, auditWriter, items, auditLogs, executedQueries, proposals };
}

test('exact 4 YSWD states match migration 010 ENUM', () => {
  assert.deepEqual(YSWD_STATES, ['received', 'under_review', 'action_taken', 'not_implemented']);
});

test('YSWD create/update enforces mandatory actionOrReason for action_taken and not_implemented', async () => {
  const db = createFakeYswdDb();
  const service = createYswdService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };

  const received = await service.create({
    authContext: admin,
    organizationId: 10,
    payload: { cohortId: 50, improvementProposalId: 7, summaryHeadline: 'Clearer SQL join examples', status: 'received' },
  });
  assert.equal(received.status, 'received');

  const review = await service.update({
    authContext: admin,
    organizationId: 10,
    itemId: received.id,
    payload: { status: 'under_review' },
  });
  assert.equal(review.status, 'under_review');

  // Missing actionOrReason must fail for action_taken & not_implemented.
  await assert.rejects(
    () => service.update({ authContext: admin, organizationId: 10, itemId: received.id, payload: { status: 'action_taken' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => service.create({
      authContext: admin,
      organizationId: 10,
      payload: { summaryHeadline: 'Deferred idea', status: 'not_implemented' },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );

  // "Done" is published only once the linked proposal has been carried out.
  await assert.rejects(
    () => service.update({ authContext: admin, organizationId: 10, itemId: received.id, payload: { status: 'action_taken', actionOrReason: 'Too early.' } }),
    (err) => err.statusCode === 409 && err.code === 'PROPOSAL_NOT_IMPLEMENTED',
  );
  db.proposals.find((p) => p.id === 7).status = 'implemented';

  const taken = await service.update({
    authContext: admin,
    organizationId: 10,
    itemId: received.id,
    payload: { status: 'action_taken', actionOrReason: 'Added annotated join diagrams to week 3 guide.' },
  });
  assert.equal(taken.status, 'action_taken');
  // A published "done" does not go back.
  await assert.rejects(
    () => service.update({ authContext: admin, organizationId: 10, itemId: received.id, payload: { status: 'received' } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  const declined = await service.create({
    authContext: admin,
    organizationId: 10,
    payload: {
      summaryHeadline: 'Move exam to midnight',
      status: 'not_implemented',
      actionOrReason: 'Conflicts with academic policy.',
    },
  });
  assert.equal(declined.status, 'not_implemented');
});

test('YSWD enforces org/cohort/proposal scoping, instructor cohort guard, non-PII DTOs, and read-only roles', async () => {
  const db = createFakeYswdDb();
  const service = createYswdService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const instructor = { userId: 2, tokenVersion: '1' };
  const employer = { userId: 3, tokenVersion: '1' };
  const learner = { userId: 4, tokenVersion: '1' };

  // Cross-org cohort / proposal rejected as 404.
  await assert.rejects(
    () => service.create({ authContext: admin, organizationId: 10, payload: { cohortId: 99, summaryHeadline: 'Bad cohort' } }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );
  await assert.rejects(
    () => service.create({ authContext: admin, organizationId: 10, payload: { improvementProposalId: 8, summaryHeadline: 'Bad prop' } }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );

  // Instructor cannot create for unassigned cohort 51.
  await assert.rejects(
    () => service.create({ authContext: instructor, organizationId: 10, payload: { cohortId: 51, summaryHeadline: 'Other cohort' } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Create valid item as instructor for assigned cohort 50.
  const item = await service.create({
    authContext: instructor,
    organizationId: 10,
    payload: { cohortId: 50, summaryHeadline: 'More practice quizzes' },
  });

  // Instructor cannot reassign cohort 50 item to unassigned cohort 51.
  await assert.rejects(
    () => service.update({ authContext: instructor, organizationId: 10, itemId: item.id, payload: { cohortId: 51 } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Learner and Employer can list non-PII DTOs, but cannot mutate.
  const learnerList = await service.list({ authContext: learner, organizationId: 10 });
  assert.equal(learnerList.length, 1);
  assert.equal('published_by_user_id' in learnerList[0], false);
  assert.equal('updated_by_user_id' in learnerList[0], false);
  assert.equal('publishedByUserId' in learnerList[0], false);
  assert.equal('updatedByUserId' in learnerList[0], false);

  await assert.rejects(
    () => service.create({ authContext: employer, organizationId: 10, payload: { summaryHeadline: 'No' } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => service.update({ authContext: learner, organizationId: 10, itemId: item.id, payload: { status: 'under_review' } }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Audit failure rolls back write.
  const failDb = createFakeYswdDb({ failAudit: true });
  const failSvc = createYswdService({ dbGateway: failDb.dbGateway, auditWriter: failDb.auditWriter });
  await assert.rejects(
    () => failSvc.create({ authContext: admin, organizationId: 10, payload: { summaryHeadline: 'Rollback check' } }),
    /audit failure/,
  );
  assert.equal(failDb.items.length, 0);
});

test('YSWD rejects cohortId vs proposal cohort_id mismatch (422) and update runs single locked authz check', async () => {
  const db = createFakeYswdDb();
  const service = createYswdService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const instructor = { userId: 2, tokenVersion: '1' };

  // Create rejects cohortId=50 paired with proposal 9 (cohort_id=51) or proposal 10 (cohort_id=null).
  for (const mismatchedProposalId of [9, 10]) {
    await assert.rejects(
      () => service.create({
        authContext: admin,
        organizationId: 10,
        payload: { cohortId: 50, improvementProposalId: mismatchedProposalId, summaryHeadline: 'Mismatch' },
      }),
      (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
    );
  }
  // Reverse mismatch: org-wide YSWD item (cohortId: null) paired with cohort-scoped proposal 7 (cohort_id=50).
  await assert.rejects(
    () => service.create({
      authContext: admin,
      organizationId: 10,
      payload: { cohortId: null, improvementProposalId: 7, summaryHeadline: 'Org-wide vs cohort proposal' },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  assert.equal(db.items.length, 0);
  assert.equal(db.auditLogs.length, 0);

  // Create valid cohort-scoped item as instructor.
  const item = await service.create({
    authContext: instructor,
    organizationId: 10,
    payload: { cohortId: 50, improvementProposalId: 7, summaryHeadline: 'Matched cohort' },
  });

  // Update rejects linking mismatched proposal 9 to cohort 50 item with 422 VALIDATION_ERROR.
  await assert.rejects(
    () => service.update({
      authContext: admin,
      organizationId: 10,
      itemId: item.id,
      payload: { improvementProposalId: 9 },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  // Update also rejects clearing cohortId to null while keeping cohort-scoped proposal 7 (cohort_id=50).
  const auditCountBefore = db.auditLogs.length;
  await assert.rejects(
    () => service.update({
      authContext: admin,
      organizationId: 10,
      itemId: item.id,
      payload: { cohortId: null },
    }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  assert.equal(db.items[0].cohort_id, '50');
  assert.equal(db.auditLogs.length, auditCountBefore);

  // Update as instructor performs only ONE locked authorizeOrgMemberInTx check.
  db.executedQueries.length = 0;
  await service.update({
    authContext: instructor,
    organizationId: 10,
    itemId: item.id,
    payload: { status: 'under_review' },
  });
  assert.equal(db.executedQueries.filter((q) => /FROM organizations WHERE/i.test(q.sql)).length, 1);
  assert.equal(db.executedQueries.filter((q) => /FROM users WHERE/i.test(q.sql)).length, 1);
  assert.equal(db.executedQueries.filter((q) => /FROM membership_roles WHERE/i.test(q.sql)).length, 1);
});

test('the boards return the cohort name so that no screen has to show an internal number', async () => {
  const sent = [];
  const tx = { async execute(sql) { sent.push(sql); return [[]]; } };
  await educationRepository.listYswdItems(tx, { organizationId: 10 });
  await educationRepository.listProposals(tx, { organizationId: 10 });
  assert.equal(sent.length, 2);
  for (const sql of sent) assert.match(sql, /SELECT c\.name FROM cohorts c[\s\S]*AS cohort_name/u);
});
