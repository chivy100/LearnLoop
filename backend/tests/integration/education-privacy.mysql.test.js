import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseEnv } from '../../src/config/env.js';
import { createDbGateway } from '../../src/db/gateway.js';
import { createAuditWriter } from '../../src/modules/trust-governance/audit-writer.js';
import { createEducationAnalyticsService } from '../../src/modules/education/analytics.service.js';
import { createImprovementProposalsService } from '../../src/modules/education/proposals.service.js';
import { REPORT_CODES } from '../../src/modules/education/report-catalogue.js';
import { cleanupTrackedFixtures } from '../helpers/fixture-cleanup.js';

// These cases are about suppression; the persistent ledger has its own MySQL test.
const openLedger = { admit: async () => ({ recorded: 0 }) };

const optedIn = process.env.LEARNLOOP_MYSQL_INTEGRATION === '1';

test('[GATED MYSQL INTEGRATION] live Education Intelligence N=10, primary/complementary suppression, differencing protection, and proposal snapshot linking', {
  skip: optedIn ? false : 'Requires explicit LEARNLOOP_MYSQL_INTEGRATION=1; default suite never connects to MySQL',
}, async (t) => {
  assert.equal(process.env.LEARNLOOP_MYSQL_INTEGRATION_CONFIRM, 'learnloop_test', 'explicit test-schema confirmation is required');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.APP_ENV, 'test');

  const config = parseEnv(process.env);
  assert.equal(config.MYSQL_DATABASE, 'learnloop_test');
  assert.equal(config.MYSQL_USER.toLowerCase(), 'learnloop_app');
  assert.equal(config.MYSQL_HOST, '127.0.0.1');
  assert.notEqual(config.MYSQL_PORT, 3308, 'integration tests must never target UAT');
  assert.ok(config.MYSQL_TLS_SERVER_NAME, 'strict TLS identity is required');
  assert.ok(config.MYSQL_SSL_CA);

  const runId = randomUUID();
  const shortId = runId.slice(0, 8);
  const periodBucket = '2026-10';
  const submittedAt = '2026-10-15 12:00:00.000';
  const fixedNow = () => new Date('2026-12-22T00:00:00.000Z');
  const gateway = createDbGateway({ config });
  const tracked = {
    learning_pulses: [],
    cohort_memberships: [],
    membership_roles: [],
    org_memberships: [],
    users: [],
  };

  let orgId;
  let orgPublicId = randomUUID();
  let programId;
  let adminUserId;
  let employerUserId;
  let cohortVisible12Id;
  let cohortSmall8Id;
  let cohortComp10Id;
  let cohortExact10Id;

  try {
    const identity = await gateway.withConnection(async (conn) => {
      const [rows] = await conn.query('SELECT DATABASE() AS databaseName, CURRENT_USER() AS currentUser');
      return rows[0];
    });
    assert.equal(identity.databaseName, 'learnloop_test');
    assert.equal(String(identity.currentUser).toLowerCase(), 'learnloop_app@localhost');

    await gateway.withTransaction(async (tx) => {
      const createUser = async (tag) => {
        const email = `privacy-${tag}-${shortId}@test.learnloop.invalid`;
        const [r] = await tx.execute(
          `INSERT INTO users (public_id, email_normalized, email_display, display_name, status, email_verified_at)
           VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))`,
          [randomUUID(), email, email, `Privacy ${tag} ${shortId}`],
        );
        return String(r.insertId);
      };

      adminUserId = await createUser('admin');
      employerUserId = await createUser('employer');
      // employerUserId and adminUserId are referenced by append-only audit_logs (ON DELETE RESTRICT).

      const [oRes] = await tx.execute(
        `INSERT INTO organizations (public_id, slug, name, description, status, created_by_user_id, verified_by_user_id, verified_at)
         VALUES (?, ?, ?, 'Synthetic org', 'approved', ?, ?, UTC_TIMESTAMP(3))`,
        [orgPublicId, `privacy-org-${shortId}`, `Privacy Org ${shortId}`, adminUserId, adminUserId],
      );
      orgId = String(oRes.insertId);

      const grantOrgRole = async (userId, roleCode) => {
        const [omRes] = await tx.execute(
          `INSERT INTO org_memberships (organization_id, user_id, status, assigned_by_user_id)
           VALUES (?, ?, 'active', ?)`,
          [orgId, userId, adminUserId],
        );
        const omId = String(omRes.insertId);
        const [mrRes] = await tx.execute(
          `INSERT INTO membership_roles (org_membership_id, role_code, status, assigned_by_user_id)
           VALUES (?, ?, 'active', ?)`,
          [omId, roleCode, adminUserId],
        );
        return { omId, mrId: String(mrRes.insertId) };
      };

      await grantOrgRole(adminUserId, 'org_admin');
      const empGrant = await grantOrgRole(employerUserId, 'employer');
      // The membership stays: the share row below refers to it and the app account cannot delete shares.
      tracked.membership_roles.push(Number(empGrant.mrId));

      const [uRes] = await tx.execute(
        `INSERT INTO education_units (organization_id, code, name, status)
         VALUES (?, ?, ?, 'active')`,
        [orgId, `UNIT-${shortId}`, `Unit ${shortId}`],
      );
      const [pRes] = await tx.execute(
        `INSERT INTO programs (organization_id, education_unit_id, code, name, status)
         VALUES (?, ?, ?, ?, 'active')`,
        [orgId, String(uRes.insertId), `PROG-${shortId}`, `Program ${shortId}`],
      );
      programId = String(pRes.insertId);

      const makeCohort = async (code, name, poolKey) => {
        const [cRes] = await tx.execute(
          `INSERT INTO cohorts (organization_id, program_id, code, name, term_label, similarity_pool_key, status)
           VALUES (?, ?, ?, ?, '2026-Q4', ?, 'active')`,
          [orgId, programId, code, name, poolKey],
        );
        return String(cRes.insertId);
      };

      const sharedPool = `pool-shared-${shortId}`;
      const separatePool = `pool-solo-${shortId}`;
      cohortVisible12Id = await makeCohort(`C12-${shortId}`, 'Cohort Visible 12', sharedPool);
      cohortSmall8Id = await makeCohort(`C08-${shortId}`, 'Cohort Small 8', sharedPool);
      cohortComp10Id = await makeCohort(`C10C-${shortId}`, 'Cohort Comp 10', sharedPool);
      cohortExact10Id = await makeCohort(`C10S-${shortId}`, 'Cohort Exact 10', separatePool);

      const seedCohortLearners = async (cohortId, prefix, count, confidenceScore) => {
        for (let i = 1; i <= count; i += 1) {
          const lid = await createUser(`${prefix}-${i}`);
          tracked.users.push(Number(lid));
          const grant = await grantOrgRole(lid, 'learner');
          tracked.org_memberships.push(Number(grant.omId));
          tracked.membership_roles.push(Number(grant.mrId));
          const [cmRes] = await tx.execute(
            `INSERT INTO cohort_memberships (cohort_id, org_membership_id, user_id, status)
             VALUES (?, ?, ?, 'active')`,
            [cohortId, grant.omId, lid],
          );
          tracked.cohort_memberships.push(Number(cmRes.insertId));
          const [lpRes] = await tx.execute(
            `INSERT INTO learning_pulses (user_id, organization_id, cohort_id, confidence_score, difficulty_level, submitted_at)
             VALUES (?, ?, ?, ?, 2, ?)`,
            [lid, orgId, cohortId, confidenceScore, submittedAt],
          );
          tracked.learning_pulses.push(Number(lpRes.insertId));
        }
      };

      await seedCohortLearners(cohortVisible12Id, 'v12', 12, 4);
      await seedCohortLearners(cohortSmall8Id, 's8', 8, 2);
      await seedCohortLearners(cohortComp10Id, 'c10', 10, 3);
      await seedCohortLearners(cohortExact10Id, 'e10', 10, 5);
    });

    const auditWriter = createAuditWriter();
    const analyticsService = createEducationAnalyticsService({
    queryLedger: openLedger,
      dbGateway: gateway,
      auditWriter,
      now: fixedNow,
    });
    const proposalsService = createImprovementProposalsService({
      dbGateway: gateway,
      auditWriter,
    });
    const adminAuth = { userId: adminUserId, tokenVersion: '1' };
    const employerAuth = { userId: employerUserId, tokenVersion: '1' };

    // 1. Live report check: zero aggregate_snapshots written by getReport.
    const [snapBefore] = await gateway.withConnection((conn) =>
      conn.execute('SELECT COUNT(*) AS n FROM aggregate_snapshots WHERE organization_id = ?', [orgId]),
    );
    assert.equal(Number(snapBefore[0].n), 0);

    const report = await analyticsService.getReport({
      authContext: adminAuth,
      organizationId: orgId,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket },
      requestId: randomUUID(),
    });
    const byId = new Map(report.cells.map((c) => [c.id, c]));
    assert.equal(byId.get(cohortSmall8Id).suppressed, true);
    assert.equal(byId.get(cohortSmall8Id).suppression, 'primary');
    assert.equal(byId.get(cohortSmall8Id).metrics, null);
    assert.equal(byId.get(cohortComp10Id).suppressed, true);
    assert.equal(byId.get(cohortComp10Id).suppression, 'complementary');
    assert.equal(byId.get(cohortComp10Id).metrics, null);
    assert.equal(byId.get(cohortVisible12Id).suppressed, false);
    assert.equal(byId.get(cohortVisible12Id).status, 'AVAILABLE');
    assert.equal(byId.get(cohortExact10Id).suppressed, false);
    assert.equal(byId.get(cohortExact10Id).distinctContributorsCount, 10);

    const [snapAfterGet] = await gateway.withConnection((conn) =>
      conn.execute('SELECT COUNT(*) AS n FROM aggregate_snapshots WHERE organization_id = ?', [orgId]),
    );
    assert.equal(Number(snapAfterGet[0].n), 0, 'getReport must compute live aggregates without persisting snapshots');

    // 2. Custom date range, cohort merging, correctionVersion, and employer field restrictions.
    await assert.rejects(
      () => analyticsService.getReport({
        authContext: adminAuth,
        organizationId: orgId,
        query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket, dateFrom: '2026-10-01', dateTo: '2026-10-15' },
        requestId: randomUUID(),
      }),
      (err) => err.statusCode === 422 && err.code === 'CUSTOM_DATE_RANGE_FORBIDDEN',
    );
    // Merging cohorts from DIFFERENT similarity_pool_keys must fail closed (COHORT_MERGE_FORBIDDEN).
    await assert.rejects(
      () => analyticsService.getReport({
        authContext: adminAuth,
        organizationId: orgId,
        query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket, cohortIds: `${cohortSmall8Id},${cohortExact10Id}` },
        requestId: randomUUID(),
      }),
      (err) => err.statusCode === 422 && err.code === 'COHORT_MERGE_FORBIDDEN',
    );
    await assert.rejects(
      () => analyticsService.getReport({
        authContext: employerAuth,
        organizationId: orgId,
        query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket },
        requestId: randomUUID(),
      }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
    );
    const employerQuery = { reportCode: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE, periodBucket };
    await assert.rejects(
      () => analyticsService.getReport({ authContext: employerAuth, organizationId: orgId, query: employerQuery, requestId: randomUUID() }),
      (err) => err.statusCode === 403 && err.code === 'REPORT_NOT_SHARED',
    );
    await gateway.withTransaction((tx) => tx.execute(
      `INSERT INTO org_share_grants (organization_id, org_membership_id, share_code, status, granted_by_user_id, granted_at)
       SELECT organization_id, id, 'ORG_COMPARABLE_COHORT_PULSE', 'active', ?, UTC_TIMESTAMP(3)
         FROM org_memberships WHERE organization_id = ? AND user_id = ?`,
      [adminUserId, orgId, employerUserId],
    ));

    const empReport = await analyticsService.getReport({
      authContext: employerAuth,
      organizationId: orgId,
      query: { reportCode: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE, periodBucket },
      requestId: randomUUID(),
    });
    // Only the pool shared by several classes is returned: never a class, never a pool of one class.
    // The pool code is an internal name, so the partner sees a number instead.
    assert.deepEqual(empReport.cells.map((c) => c.id), ['pool-1']);
    const empVisible = empReport.cells[0];
    assert.ok(empVisible);
    assert.equal(Object.hasOwn(empVisible.metrics, 'responseCount'), false, 'employer must not see responseCount');

    // Differencing protection via composition ledger provider.
    const diffAnalytics = createEducationAnalyticsService({
    queryLedger: openLedger,
      dbGateway: gateway,
      auditWriter,
      now: fixedNow,
      compositionLedgerProvider: async () => [{
        reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
        cohortIds: [cohortExact10Id],
        periodBucket,
        contributorIds: tracked.users.slice(-10, -2).map(String), // differs by < 10
      }],
    });
    await assert.rejects(
      () => diffAnalytics.getReport({
        authContext: adminAuth,
        organizationId: orgId,
        query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket, cohortId: cohortExact10Id },
        requestId: randomUUID(),
      }),
      (err) => err.statusCode === 422,
    );

    // 3. Snapshot persistence ONLY for Improvement Proposal.
    const visibleSnap = await analyticsService.persistProposalSnapshot({
      authContext: adminAuth,
      organizationId: orgId,
      payload: {
        reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
        periodBucket,
        cohortId: cohortExact10Id,
        programId,
      },
      requestId: randomUUID(),
    });
    assert.equal(visibleSnap.suppressionState, 'visible');
    assert.equal(visibleSnap.distinctContributorsCount, 10);

    const suppressedSnap = await analyticsService.persistProposalSnapshot({
      authContext: adminAuth,
      organizationId: orgId,
      payload: {
        reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
        periodBucket,
        cohortId: cohortSmall8Id,
        programId,
      },
      requestId: randomUUID(),
    });
    assert.equal(suppressedSnap.suppressionState, 'primary_suppressed');
    assert.equal(suppressedSnap.metricsPayload, null);

    // Linking suppressed snapshot must fail closed.
    await assert.rejects(
      () => proposalsService.create({
        authContext: adminAuth,
        organizationId: orgId,
        payload: {
          title: `Blocked Suppressed Proposal ${shortId}`,
          problemSummary: 'Attempting to link N=8 suppressed snapshot.',
          evidenceSummary: 'Must be rejected.',
          cohortId: cohortSmall8Id,
          aggregateSnapshotId: suppressedSnap.id,
        },
        requestId: randomUUID(),
      }),
      (err) => err.statusCode === 422 && err.code === 'SUPPRESSED_COHORT_CANNOT_LINK',
    );

    // Linking visible N=10 snapshot succeeds in draft and transitions to under_review.
    const proposal = await proposalsService.create({
      authContext: adminAuth,
      organizationId: orgId,
      payload: {
        title: `Live Proposal ${shortId}`,
        problemSummary: 'Confidence check based on N=10 visible snapshot.',
        evidenceSummary: 'Linked to fixed aggregate snapshot.',
        cohortId: cohortExact10Id,
        aggregateSnapshotId: visibleSnap.id,
      },
      requestId: randomUUID(),
    });
    assert.equal(proposal.status, 'draft');

    const transitioned = await proposalsService.transition({
      authContext: adminAuth,
      organizationId: orgId,
      proposalId: proposal.id,
      payload: { status: 'under_review', noteText: 'Submitted for live verification.' },
      requestId: randomUUID(),
    });
    assert.equal(transitioned.status, 'under_review');

    t.diagnostic(JSON.stringify({
      test: 'education privacy',
      runId,
      database: identity.databaseName,
      currentUser: identity.currentUser,
      cohortCounts: { visible12: 12, smallPrimary8: 8, comp10: 10, exactSolo10: 10 },
      primarySuppressed: cohortSmall8Id,
      complementarySuppressed: cohortComp10Id,
      snapshotsPersistedOnGetReport: 0,
      visibleSnapshotId: visibleSnap.id,
      suppressedSnapshotId: suppressedSnap.id,
      proposalId: proposal.id,
      proposalFinalStatus: transitioned.status,
      cleanedMutableRows: {
        learning_pulses: tracked.learning_pulses.length,
        cohort_memberships: tracked.cohort_memberships.length,
        users: tracked.users.length,
      },
      preservedAppendOnlyTables: ['aggregate_snapshots (2 rows)', 'proposal_updates (2 rows)', 'audit_logs (admin+employer FK-anchored)'],
    }));
  } finally {
    try {
      await cleanupTrackedFixtures({
        dbGateway: gateway,
        appEnv: config.APP_ENV,
        nodeEnv: config.NODE_ENV,
        databaseName: config.MYSQL_DATABASE,
        trackedIdsByTable: tracked,
      });
    } finally {
      await gateway.close();
    }
  }
});
