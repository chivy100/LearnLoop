import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROPOSAL_STATES,
  PROPOSAL_TRANSITIONS,
  createImprovementProposalsService,
} from '../../src/modules/education/proposals.service.js';

function createFakeProposalsDb({ failAudit = false } = {}) {
  const orgs = [{ id: 10, public_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'approved' }];
  const users = [
    { id: 1, status: 'active', token_version: '1' },
    { id: 2, status: 'active', token_version: '1' },
    { id: 3, status: 'active', token_version: '1' },
    { id: 4, status: 'active', token_version: '1' },
    { id: 7, status: 'active', token_version: '1' },
  ];
  const memberships = [
    { id: 101, organization_id: 10, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 102, organization_id: 10, user_id: 2, status: 'active', permission_version: '1', roles: ['instructor'] },
    { id: 103, organization_id: 10, user_id: 3, status: 'active', permission_version: '1', roles: ['employer'] },
    { id: 107, organization_id: 10, user_id: 7, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 104, organization_id: 10, user_id: 4, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 105, organization_id: 10, user_id: 5, status: 'revoked', permission_version: '1', roles: ['instructor'] },
    { id: 106, organization_id: 99, user_id: 6, status: 'active', permission_version: '1', roles: ['instructor'] },
  ];
  const instructorAssignments = [{ organization_id: 10, user_id: 2, cohort_id: 50, role_scope: 'instructor', status: 'active' }];
  const cohorts = [{ id: 50, organization_id: 10 }];
  const snapshots = [
    { id: 1, organization_id: 10, cohort_id: 50, distinct_contributors_count: 14, suppression_state: 'visible' },
    { id: 2, organization_id: 10, cohort_id: 50, distinct_contributors_count: 6, suppression_state: 'primary_suppressed' },
    { id: 3, organization_id: 10, cohort_id: 50, distinct_contributors_count: 12, suppression_state: 'complementary_suppressed' },
    { id: 4, organization_id: 10, cohort_id: 50, distinct_contributors_count: 9, suppression_state: 'visible' },
    { id: 5, organization_id: 99, cohort_id: 50, distinct_contributors_count: 20, suppression_state: 'visible' },
  ];
  const proposals = [];
  const updates = [];
  const auditLogs = [];
  const executedQueries = [];

  const auditWriter = {
    async record(entry) {
      if (failAudit) throw new Error('audit DB unavailable');
      auditLogs.push({ ...entry, tx: undefined });
    },
  };

  const dbGateway = {
    async withTransaction(fn) {
      const pSnap = JSON.stringify(proposals);
      const uLen = updates.length;
      const aLen = auditLogs.length;

      const tx = {
        async execute(sql, params = []) {
          executedQueries.push({ sql, params });
          if (/user_notifications/i.test(sql)) return [/^\s*SELECT/i.test(sql) ? [] : { affectedRows: 1 }];
          if (/SELECT om\.user_id FROM org_memberships om/i.test(sql)) return [[{ user_id: 1 }, { user_id: 7 }]];
          if (/FROM proposal_updates pu JOIN users/i.test(sql)) return [updates.filter((u) => params.map(String).includes(String(u.improvement_proposal_id)))];
          if (/SELECT id, display_name FROM users WHERE id IN/i.test(sql)) return [users.filter((u) => params.map(String).includes(String(u.id)))];
          if (/FROM aggregate_snapshots[\s\S]*id IN/i.test(sql)) return [snapshots.filter((s) => params.slice(1).map(String).includes(String(s.id)))];
          if (/FROM organizations WHERE id = \?/i.test(sql)) {
            return [orgs.filter((o) => String(o.id) === String(params[0]))];
          }
          if (/FROM users WHERE id = \?/i.test(sql)) {
            return [users.filter((u) => String(u.id) === String(params[0]))];
          }
          if (/FROM org_memberships om JOIN users u/i.test(sql)) {
            const active = memberships.some((m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]) && m.status === 'active')
              && users.some((u) => String(u.id) === String(params[1]) && u.status === 'active');
            return [active ? [{ 1: 1 }] : []];
          }
          if (/FROM org_memberships WHERE organization_id = \? AND user_id = \? AND status = 'active'/i.test(sql)) {
            return [
              memberships
                .filter((m) => String(m.organization_id) === String(params[0]) && String(m.user_id) === String(params[1]) && m.status === 'active')
                .map(() => ({ 1: 1 })),
            ];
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
                  && (cohortIds.length === 0 || cohortIds.map(String).includes(String(a.cohort_id))),
              ),
            ];
          }
          if (/FROM cohorts WHERE id = \? AND organization_id = \?/i.test(sql)) {
            return [cohorts.filter((c) => String(c.id) === String(params[0]) && String(c.organization_id) === String(params[1]))];
          }
          if (/FROM aggregate_snapshots/i.test(sql)) {
            return [snapshots.filter((s) => String(s.id) === String(params[0]) && String(s.organization_id) === String(params[1]))];
          }
          if (/INSERT INTO improvement_proposals/i.test(sql)) {
            const id = proposals.length + 1;
            proposals.push({
              id,
              organization_id: params[0],
              cohort_id: params[1],
              aggregate_snapshot_id: params[2],
              owner_user_id: params[3],
              title: params[4],
              problem_summary: params[5],
              evidence_summary: params[6],
              created_by_user_id: params[7],
              status: 'draft',
              decision_reason: null,
              implementation_note: null,
              outcome_summary: null,
              created_at: '2026-12-22T00:00:00.000Z',
              updated_at: '2026-12-22T00:00:00.000Z',
            });
            return [{ insertId: id }];
          }
          if (/SELECT id FROM proposal_updates/i.test(sql)) {
            return [updates.filter((u) => String(u.improvement_proposal_id) === String(params[0]) && String(u.author_user_id) === String(params[1]))];
          }
          if (/INSERT INTO proposal_updates/i.test(sql)) {
            const id = updates.length + 1;
            if (params.length === 3) {
              updates.push({
                id,
                improvement_proposal_id: params[0],
                author_user_id: params[1],
                previous_status: null,
                new_status: 'draft',
                note_text: params[2],
              });
            } else {
              updates.push({
                id,
                improvement_proposal_id: params[0],
                author_user_id: params[1],
                previous_status: params[2],
                new_status: params[3],
                note_text: params[4],
              });
            }
            return [{ insertId: id }];
          }
          if (/UPDATE improvement_proposals/i.test(sql)) {
            const row = proposals.find((p) => String(p.id) === String(params[6]) && String(p.organization_id) === String(params[7]));
            if (row) {
              row.status = params[0];
              row.aggregate_snapshot_id = params[1];
              row.owner_user_id = params[2];
              row.decision_reason = params[3];
              row.implementation_note = params[4];
              row.outcome_summary = params[5];
            }
            return [{ affectedRows: row ? 1 : 0 }];
          }
          if (/FROM improvement_proposals/i.test(sql)) {
            if (/WHERE id = \? AND organization_id = \?/i.test(sql)) {
              return [proposals.filter((p) => String(p.id) === String(params[0]) && String(p.organization_id) === String(params[1]))];
            }
            return [proposals.filter((p) => String(p.organization_id) === String(params[0]))];
          }
          if (/FROM proposal_reviews r/i.test(sql) && /FOR SHARE/i.test(sql)) return [[], []];

          throw new Error(`Unexpected SQL: ${sql}`);
        },
      };

      try {
        return await fn(tx);
      } catch (err) {
        proposals.length = 0;
        proposals.push(...JSON.parse(pSnap));
        updates.length = uLen;
        auditLogs.length = aLen;
        throw err;
      }
    },
  };

  return { dbGateway, auditWriter, users, proposals, updates, auditLogs, executedQueries };
}

test('exact 8 proposal states match migration 010 ENUM', () => {
  assert.deepEqual(PROPOSAL_STATES, [
    'draft',
    'under_review',
    'approved',
    'rejected',
    'deferred',
    'in_progress',
    'implemented',
    'outcome_reviewed',
  ]);
  assert.deepEqual(Object.keys(PROPOSAL_TRANSITIONS), PROPOSAL_STATES);
});

test('full happy-path 8-state lifecycle including deferred/rejected branches and atomic updates+audit', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const approver = { userId: 7, tokenVersion: '1' };

  const created = await service.create({
    authContext: admin,
    organizationId: 10,
    payload: {
      cohortId: 50,
      snapshotId: 1,
      title: 'Add lab hints for week 4',
      problemSummary: 'Cohort pulse flagged difficulty spike.',
      evidenceSummary: 'Visible snapshot >= 10 contributors.',
    },
  });
  assert.equal(created.status, 'draft');

  // draft -> under_review
  let cur = await service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'under_review' } });
  assert.equal(cur.status, 'under_review');

  // under_review -> deferred (requires decisionReason)
  await assert.rejects(
    () => service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'deferred' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  cur = await service.transition({
    authContext: admin,
    organizationId: 10,
    proposalId: created.id,
    payload: { status: 'deferred', decisionReason: 'Wait until next sprint review.' },
  });
  assert.equal(cur.status, 'deferred');

  // deferred -> under_review -> approved (requires ownerUserId)
  await service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'under_review' } });
  await assert.rejects(
    () => service.transition({ authContext: approver, organizationId: 10, proposalId: created.id, payload: { status: 'approved' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  cur = await service.transition({ authContext: approver, organizationId: 10, proposalId: created.id, payload: { status: 'approved', ownerUserId: 2 } });
  assert.equal(cur.status, 'approved');

  // approved -> in_progress -> implemented (requires implementationNote) -> outcome_reviewed (requires outcomeSummary)
  // Only the person in charge carries the work out.
  const owner = { userId: 2, tokenVersion: '1' };
  await assert.rejects(
    () => service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'in_progress' } }),
    (err) => err.statusCode === 403 && err.code === 'PROPOSAL_OWNER_ONLY',
  );
  cur = await service.transition({ authContext: owner, organizationId: 10, proposalId: created.id, payload: { status: 'in_progress' } });
  assert.equal(cur.status, 'in_progress');
  await assert.rejects(
    () => service.addProgress({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { noteText: 'Not mine' } }),
    (err) => err.statusCode === 403 && err.code === 'PROPOSAL_OWNER_ONLY',
  );
  await service.addProgress({ authContext: owner, organizationId: 10, proposalId: created.id, payload: { noteText: 'Two of three labs written.' } });
  await assert.rejects(
    () => service.transition({ authContext: owner, organizationId: 10, proposalId: created.id, payload: { status: 'implemented' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  cur = await service.transition({
    authContext: owner,
    organizationId: 10,
    proposalId: created.id,
    payload: { status: 'implemented', implementationNote: 'Published guided lab notes.' },
  });
  assert.equal(cur.status, 'implemented');
  await assert.rejects(
    () => service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'outcome_reviewed' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    () => service.transition({ authContext: owner, organizationId: 10, proposalId: created.id, payload: { status: 'outcome_reviewed', outcomeSummary: 'Mine' } }),
    (err) => err.statusCode === 403 && err.code === 'RECUSAL_REQUIRED',
  );
  cur = await service.transition({
    authContext: admin,
    organizationId: 10,
    proposalId: created.id,
    payload: { status: 'outcome_reviewed', outcomeSummary: 'Difficulty rate dropped next finalized period.' },
  });
  assert.equal(cur.status, 'outcome_reviewed');

  // Terminal state blocks further transitions.
  await assert.rejects(
    () => service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'draft' } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  // Separate proposal rejected branch (terminal).
  const p2 = await service.create({
    authContext: admin,
    organizationId: 10,
    payload: { title: 'P2', problemSummary: 'Prob', evidenceSummary: 'Evid' },
  });
  await service.transition({ authContext: admin, organizationId: 10, proposalId: p2.id, payload: { status: 'under_review' } });
  await assert.rejects(
    () => service.transition({ authContext: admin, organizationId: 10, proposalId: p2.id, payload: { status: 'rejected' } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  const rej = await service.transition({
    authContext: admin,
    organizationId: 10,
    proposalId: p2.id,
    payload: { status: 'rejected', decisionReason: 'Out of V1 scope.' },
  });
  assert.equal(rej.status, 'rejected');
  await assert.rejects(
    () => service.transition({ authContext: approver, organizationId: 10, proposalId: p2.id, payload: { status: 'approved', ownerUserId: 2 } }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  assert.equal(db.updates.length, db.auditLogs.length);
  assert.equal(db.updates[0].previous_status, null);
  assert.equal(db.updates[0].new_status, 'draft');
});

test('linking suppressed, low-count, missing, or cross-org snapshots returns 422 SUPPRESSED_COHORT_CANNOT_LINK', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const approver = { userId: 7, tokenVersion: '1' };

  for (const badSnapshotId of [2, 3, 4, 5, 999]) {
    await assert.rejects(
      () => service.create({
        authContext: admin,
        organizationId: 10,
        payload: {
          cohortId: 50,
          snapshotId: badSnapshotId,
          title: 'Bad Link',
          problemSummary: 'Problem',
          evidenceSummary: 'Evidence',
        },
      }),
      (err) => err.statusCode === 422 && err.code === 'SUPPRESSED_COHORT_CANNOT_LINK',
    );
  }
  assert.equal(db.proposals.length, 0);
});

test('illegal state skip, employer has no proposal access, and rollback on audit failure', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const instructor = { userId: 2, tokenVersion: '1' };
  const employer = { userId: 3, tokenVersion: '1' };

  const p = await service.create({
    authContext: instructor,
    organizationId: 10,
    payload: { cohortId: 50, snapshotId: 1, title: 'T', problemSummary: 'P', evidenceSummary: 'E' },
  });

  // Skip draft -> approved must fail 409.
  await assert.rejects(
    () => service.transition({
      authContext: instructor,
      organizationId: 10,
      proposalId: p.id,
      payload: { status: 'approved', ownerUserId: 2 },
    }),
    (err) => err.statusCode === 409 && err.code === 'INVALID_STATE_TRANSITION',
  );

  // Proposals are staff working papers: an employer can neither read, create nor transition them.
  await assert.rejects(
    () => service.list({ authContext: employer, organizationId: 10 }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => service.create({
      authContext: employer,
      organizationId: 10,
      payload: { title: 'Nope', problemSummary: 'P', evidenceSummary: 'E' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => service.transition({
      authContext: employer,
      organizationId: 10,
      proposalId: p.id,
      payload: { status: 'under_review' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Rollback when auditWriter fails.
  const failDb = createFakeProposalsDb({ failAudit: true });
  const failSvc = createImprovementProposalsService({ dbGateway: failDb.dbGateway, auditWriter: failDb.auditWriter });
  await assert.rejects(
    () => failSvc.create({
      authContext: instructor,
      organizationId: 10,
      payload: { cohortId: 50, snapshotId: 1, title: 'T', problemSummary: 'P', evidenceSummary: 'E' },
    }),
    /audit DB unavailable/,
  );
  assert.equal(failDb.proposals.length, 0);
  assert.equal(failDb.updates.length, 0);
});

test('ownerUserId must hold active org membership (422) and transition runs single locked authz check', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const approver = { userId: 7, tokenVersion: '1' };
  const instructor = { userId: 2, tokenVersion: '1' };

  // Create rejects revoked (5), cross-org (6), and non-existent (999) ownerUserId with 422 VALIDATION_ERROR.
  for (const invalidOwnerId of [5, 6, 999]) {
    await assert.rejects(
      () => service.create({
        authContext: admin,
        organizationId: 10,
        payload: {
          title: 'Invalid Owner',
          problemSummary: 'Prob',
          evidenceSummary: 'Evid',
          ownerUserId: invalidOwnerId,
        },
      }),
      (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(db.proposals.length, 0);

  // Instructor creates proposal in assigned cohort 50 and transitions it.
  const proposal = await service.create({
    authContext: instructor,
    organizationId: 10,
    payload: { cohortId: 50, title: 'Valid', problemSummary: 'P', evidenceSummary: 'E' },
  });

  // Reset query log before transition to assert single locked authorizeOrgMemberInTx check.
  db.executedQueries.length = 0;
  await service.transition({
    authContext: instructor,
    organizationId: 10,
    proposalId: proposal.id,
    payload: { status: 'under_review' },
  });
  const orgAuthzCalls = db.executedQueries.filter((q) => /FROM organizations WHERE/i.test(q.sql));
  const userAuthzCalls = db.executedQueries.filter((q) => /FROM users WHERE/i.test(q.sql));
  const roleAuthzCalls = db.executedQueries.filter((q) => /FROM membership_roles WHERE/i.test(q.sql));
  assert.equal(orgAuthzCalls.length, 1);
  assert.equal(userAuthzCalls.length, 1);
  assert.equal(roleAuthzCalls.length, 1);

  // Transition to approved rejects revoked/cross-org/missing ownerUserId with 422 VALIDATION_ERROR.
  for (const invalidOwnerId of [5, 6, 999]) {
    await assert.rejects(
      () => service.transition({
        authContext: approver,
        organizationId: 10,
        proposalId: proposal.id,
        payload: { status: 'approved', ownerUserId: invalidOwnerId },
      }),
      (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
    );
  }
});

test('an owner whose account is no longer active is rejected at approval', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const admin = { userId: 1, tokenVersion: '1' };
  const approver = { userId: 7, tokenVersion: '1' };
  const created = await service.create({ authContext: admin, organizationId: 10, payload: { title: 'Owner account', problemSummary: 'P', evidenceSummary: 'E' } });
  await service.transition({ authContext: admin, organizationId: 10, proposalId: created.id, payload: { status: 'under_review' } });
  db.users.find((u) => u.id === 2).status = 'suspended';
  await assert.rejects(
    () => service.transition({ authContext: approver, organizationId: 10, proposalId: created.id, payload: { status: 'approved', ownerUserId: 2 } }),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
  assert.equal(db.proposals[0].status, 'under_review');
});

test('the author of a proposal cannot approve it, with or without a recorded author', async () => {
  const db = createFakeProposalsDb();
  const service = createImprovementProposalsService({ dbGateway: db.dbGateway, auditWriter: db.auditWriter });
  const author = { userId: 1, tokenVersion: '1' };
  const other = { userId: 7, tokenVersion: '1' };
  const approve = (authContext, proposalId) => service.transition({ authContext, organizationId: 10, proposalId, payload: { status: 'approved', ownerUserId: 2 } });
  const open = async (title) => {
    const created = await service.create({ authContext: author, organizationId: 10, payload: { title, problemSummary: 'P', evidenceSummary: 'E' } });
    await service.transition({ authContext: author, organizationId: 10, proposalId: created.id, payload: { status: 'under_review' } });
    return created.id;
  };

  const known = await open('Known author');
  await assert.rejects(() => approve(author, known), (error) => error.statusCode === 403 && error.code === 'RECUSAL_REQUIRED');
  assert.equal(db.proposals.at(-1).status, 'under_review');
  assert.equal((await approve(other, known)).status, 'approved');

  const legacy = await open('Older proposal');
  db.proposals.at(-1).created_by_user_id = null;
  // No recorded author: one approver is not enough (two recorded reviews; see the MySQL test).
  await assert.rejects(() => approve(other, legacy), (error) => error.statusCode === 409 && error.code === 'TWO_REVIEWS_REQUIRED');
  assert.equal(db.proposals.at(-1).status, 'under_review');
});
