import assert from 'node:assert/strict';
import test from 'node:test';
import { EducationError } from '../../src/modules/education/education-errors.js';
import {
  MIN_DISTINCT_CONTRIBUTORS,
  SUPPRESSION_STATES,
  assertNoCohortMerging,
  buildSnapshotSuppressionState,
  suppressAggregateCells,
} from '../../src/modules/education/suppression-solver.js';
import {
  REPORT_ALLOWLIST,
  REPORT_CODES,
  assertDisjointPeriodQuery,
  evaluateCompositionLedger,
  getCatalogueForRoles,
  isoWeeksInYear,
  parseCorrectionVersion,
  parsePeriodBucket,
} from '../../src/modules/education/report-catalogue.js';
import { createEducationAnalyticsService } from '../../src/modules/education/analytics.service.js';
import {
  FORBIDDEN_PORT_OUTPUT_KEYS,
  createLearningSupportAggregatePort,
  sanitizeAggregatePortOutput,
} from '../../src/modules/education/learning-support-aggregate.port.js';

// These cases are about suppression; the persistent ledger has its own MySQL test.
const openLedger = { admit: async () => ({ recorded: 0 }) };

const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');
const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

const FORBIDDEN_SQL_IDENTIFIERS = [
  /\blearning_journals\b/i,
  /\bowner_user_id\b/i,
  /\bconfidence_level\b/i,
  /\bneeds_help\b/i,
  /\bdifficult_topic\b/i,
  /\bfs\.body\b/i,
  /\bfs\.public_id\b/i,
  /\bfs\.target_recipient_user_id\b/i,
];

function makeIds(prefix, count) {
  return Array.from({ length: count }, (_, idx) => `${prefix}-user-${idx}`);
}

function createFakeAnalyticsDb({
  shared = ['ORG_COMPARABLE_COHORT_PULSE'],
  orgs = [{ id: 10, public_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'approved' }],
  users = [
    { id: 1, status: 'active', token_version: '1' },
    { id: 2, status: 'active', token_version: '1' },
    { id: 3, status: 'active', token_version: '1' },
    { id: 4, status: 'active', token_version: '1' },
    { id: 5, status: 'active', token_version: '1' },
  ],
  memberships = [
    { id: 101, organization_id: 10, user_id: 1, status: 'active', permission_version: '1', roles: ['org_admin'] },
    { id: 102, organization_id: 10, user_id: 2, status: 'active', permission_version: '1', roles: ['instructor'] },
    { id: 103, organization_id: 10, user_id: 3, status: 'active', permission_version: '1', roles: ['employer'] },
    { id: 104, organization_id: 10, user_id: 4, status: 'active', permission_version: '1', roles: ['learner'] },
    { id: 105, organization_id: 10, user_id: 5, status: 'active', permission_version: '1', roles: ['instructor'] },
  ],
  instructorAssignments = [{ organization_id: 10, user_id: 2, cohort_id: 50, role_scope: 'instructor', status: 'active' }],
  programs = [{ id: 20, organization_id: 10 }],
  cohorts = [
    { id: 50, organization_id: 10, program_id: 20, name: 'Cohort Alpha', similarity_pool_key: 'cs-2026' },
    { id: 51, organization_id: 10, program_id: 20, name: 'Cohort Beta', similarity_pool_key: 'cs-2026' },
  ],
  learningPulses = [],
  feedbackSubmissions = [],
  feedbackLinkages = [],
  failAudit = false,
} = {}) {
  const snapshots = [];
  const auditLogs = [];
  const queriesExecuted = [];

  const auditWriter = {
    async record(entry) {
      if (failAudit) {
        throw new Error('simulated audit write failure');
      }
      auditLogs.push({ ...entry, tx: undefined });
    },
  };

  const dbGateway = {
    async withTransaction(fn) {
      const snapCountBefore = snapshots.length;
      const auditCountBefore = auditLogs.length;
      const tx = {
        async execute(sql, params = []) {
          queriesExecuted.push({ sql, params });
          for (const pattern of FORBIDDEN_SQL_IDENTIFIERS) {
            assert.equal(pattern.test(sql), false, `Forbidden SQL identifier matched ${pattern} in: ${sql}`);
          }

          if (/FROM organizations WHERE id = \?/i.test(sql)) {
            return [orgs.filter((o) => String(o.id) === String(params[0]))];
          }
          if (/FROM organizations WHERE public_id = \?/i.test(sql)) {
            return [orgs.filter((o) => o.public_id === params[0])];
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
                  && a.role_scope === 'instructor'
                  && a.status === 'active'
                  && (cohortIds.length === 0 || cohortIds.map(String).includes(String(a.cohort_id))),
              ),
            ];
          }
          if (/FROM learning_pulses lp/i.test(sql)) {
            assert.match(sql, /\blp\.user_id\b/i);
            assert.match(sql, /\blp\.confidence_score\b/i);
            assert.match(sql, /\blp\.difficulty_level\b/i);
            // Rows without the measured value are neither averaged nor counted as contributors.
            assert.match(sql, /AND (lp\.(confidence_score|difficulty_level) IS NOT NULL|\(lp\.confidence_score IS NOT NULL OR lp\.difficulty_level IS NOT NULL\))/);
            assert.match(sql, /\blp\.submitted_at\s*>=\s*\?\s+AND\s+lp\.submitted_at\s*<\s*\?/i);
            const [orgId, startIso, endIso, ...cohortIds] = params;
            const cohortSet = cohortIds.length > 0 ? new Set(cohortIds.map(String)) : null;
            const rows = learningPulses
              .filter(
                (lp) => String(lp.organization_id) === String(orgId)
                  && lp.cohort_id !== null
                  && lp.submitted_at >= startIso
                  && lp.submitted_at < endIso
                  && (!cohortSet || cohortSet.has(String(lp.cohort_id))),
              )
              .map((lp) => {
                const cohort = cohorts.find((c) => String(c.id) === String(lp.cohort_id) && String(c.organization_id) === String(orgId));
                return {
                  cohort_id: lp.cohort_id,
                  cohort_label: cohort?.name ?? String(lp.cohort_id),
                  similarity_pool_key: cohort?.similarity_pool_key ?? null,
                  confidence_score: lp.confidence_score,
                  difficulty_level: lp.difficulty_level,
                  user_id: lp.user_id,
                };
              });
            return [rows];
          }
          if (/FROM feedback_submissions fs/i.test(sql)) {
            assert.match(sql, /\bfs\.topic\b/i);
            assert.match(sql, /\bfs\.created_at\s*>=\s*\?\s+AND\s+fs\.created_at\s*<\s*\?/i);
            assert.match(sql, /\bJOIN feedback_sender_refs fsr\b/i);
            assert.match(sql, /\bHEX\(fsr\.sender_ref\)/i);
            const [orgId, startIso, endIso, ...cohortIds] = params;
            const cohortSet = cohortIds.length > 0 ? new Set(cohortIds.map(String)) : null;
            const rows = feedbackSubmissions
              .filter(
                (fs) => String(fs.organization_id) === String(orgId)
                  && fs.cohort_id !== null
                  && fs.created_at >= startIso
                  && fs.created_at < endIso
                  && (!cohortSet || cohortSet.has(String(fs.cohort_id))),
              )
              .flatMap((fs) => {
                const link = feedbackLinkages.find(
                  (l) => String(l.feedback_id) === String(fs.id)
                    && l.linkage_status === 'active'
                    && l.sender_user_id !== null,
                );
                if (!link) return [];
                const cohort = cohorts.find((c) => String(c.id) === String(fs.cohort_id) && String(c.organization_id) === String(orgId));
                return [{
                  cohort_id: fs.cohort_id,
                  cohort_label: cohort?.name ?? String(fs.cohort_id),
                  similarity_pool_key: cohort?.similarity_pool_key ?? null,
                  topic: fs.topic,
                  sender_ref: link.sender_user_id,
                }];
              });
            return [rows];
          }
          if (/FROM cohorts WHERE organization_id = \? AND id = \?/i.test(sql)) {
            return [cohorts.filter((c) => String(c.organization_id) === String(params[0]) && String(c.id) === String(params[1]))];
          }
          if (/FROM programs WHERE organization_id = \? AND id = \?/i.test(sql)) {
            return [programs.filter((p) => String(p.organization_id) === String(params[0]) && String(p.id) === String(params[1]))];
          }
          if (/INSERT INTO aggregate_snapshots/i.test(sql)) {
            const id = snapshots.length + 1;
            snapshots.push({
              id,
              organization_id: params[0],
              program_id: params[1],
              cohort_id: params[2],
              report_catalogue_code: params[3],
              period_bucket_key: params[4],
              distinct_contributors_count: params[5],
              suppression_state: params[6],
              metrics_payload_json: params[7],
            });
            return [{ insertId: id }];
          }
          if (/FROM org_share_grants/.test(sql)) {
            return [shared.includes(params[2]) ? [{ id: 1 }] : []];
          }
          throw new Error(`Unexpected SQL in fake analytics DB: ${sql}`);
        },
      };

      try {
        return await fn(tx);
      } catch (err) {
        snapshots.length = snapCountBefore;
        auditLogs.length = auditCountBefore;
        throw err;
      }
    },
  };

  return { dbGateway, auditWriter, snapshots, auditLogs, queriesExecuted };
}

function makePulses({ organizationId = 10, cohortId = 50, count, startIndex = 1, submittedAt = '2026-11-15 10:00:00.000', confidence = 4, difficulty = 2 }) {
  return Array.from({ length: count }, (_, idx) => ({
    user_id: `pulse-u-${cohortId}-${startIndex + idx}`,
    organization_id: organizationId,
    cohort_id: cohortId,
    confidence_score: confidence,
    difficulty_level: difficulty,
    submitted_at: submittedAt,
  }));
}

test('suppression solver enforces N=10 distinct Set count (duplicate IDs never inflate)', () => {
  assert.equal(MIN_DISTINCT_CONTRIBUTORS, 10);
  const dupIds = [...makeIds('a', 9), 'a-user-0', 'a-user-1', 'a-user-2'];
  const [small, minimum] = suppressAggregateCells([
    { id: 'c1', label: 'Small', similarityKey: 'pool-a', contributorIds: dupIds, value: 4.1 },
    { id: 'c2', label: 'Minimum', similarityKey: 'pool-b', contributorIds: makeIds('b', 10), value: 3.8 },
  ]);

  assert.equal(small.suppressed, true);
  assert.equal(small.suppression, 'primary');
  assert.equal(small.suppressionState, SUPPRESSION_STATES.PRIMARY);
  assert.equal(small.status, 'INSUFFICIENT_DATA');
  assert.equal(small.value, null);
  assert.equal(small.distinctContributorsCount, null);
  assert.equal('contributorIds' in small, false);
  assert.equal('similarityKey' in small, false);

  assert.equal(minimum.suppressed, false);
  assert.equal(minimum.suppressionState, SUPPRESSION_STATES.VISIBLE);
  assert.equal(minimum.status, 'AVAILABLE');
  assert.equal(minimum.value, 3.8);
  assert.equal(minimum.distinctContributorsCount, 10);
});

test('complementary suppression protects single primary cell and small multiple-primary sum within same similarityKey', () => {
  const rowsSingle = suppressAggregateCells([
    { id: 'small', label: 'Small', similarityKey: 'pool-1', contributorIds: makeIds('s', 4), value: 1 },
    { id: 'medium', label: 'Medium', similarityKey: 'pool-1', contributorIds: makeIds('m', 12), value: 2 },
    { id: 'large', label: 'Large', similarityKey: 'pool-1', contributorIds: makeIds('l', 30), value: 3 },
    { id: 'other', label: 'Other', similarityKey: 'pool-2', contributorIds: makeIds('o', 15), value: 4 },
  ]);
  assert.deepEqual(rowsSingle.map((r) => [r.id, r.suppression, r.value]), [
    ['small', 'primary', null],
    ['medium', 'complementary', null],
    ['large', null, 3],
    ['other', null, 4],
  ]);

  const rowsMultiSmall = suppressAggregateCells([
    { id: 'p1', label: 'P1', similarityKey: 'pool-1', contributorIds: makeIds('p1', 3), value: 1 },
    { id: 'p2', label: 'P2', similarityKey: 'pool-1', contributorIds: makeIds('p2', 4), value: 2 },
    { id: 'vis', label: 'Vis', similarityKey: 'pool-1', contributorIds: makeIds('v', 20), value: 3 },
  ]);
  assert.equal(rowsMultiSmall[2].suppression, 'complementary');
  assert.equal(rowsMultiSmall[2].value, null);

  const rowsNoVisible = suppressAggregateCells([
    { id: 'pa', label: 'PA', similarityKey: 'pool-1', contributorIds: makeIds('pa', 3), value: 1 },
    { id: 'pb', label: 'PB', similarityKey: 'pool-1', contributorIds: makeIds('pb', 6), value: 2 },
    { id: 'other', label: 'Other', similarityKey: 'pool-2', contributorIds: makeIds('ot', 20), value: 4 },
  ]);
  assert.deepEqual(rowsNoVisible.map((r) => r.suppression), ['primary', 'primary', null]);
});

test('anti-cohort-merging guard rejects merging unrelated or unlabeled cohorts', () => {
  assert.equal(
    assertNoCohortMerging({ cohortIds: ['1', '2'], similarityKeyByCohort: { 1: 'cs-2026', 2: 'cs-2026' } }),
    'cs-2026',
  );
  assert.throws(
    () => assertNoCohortMerging({ cohortIds: ['1', '2'], similarityKeyByCohort: { 1: 'cs-2026', 2: 'art-2026' } }),
    (err) => err instanceof EducationError && err.statusCode === 422 && err.code === 'COHORT_MERGE_FORBIDDEN',
  );
  assert.throws(
    () => assertNoCohortMerging({ cohortIds: ['1', '2'], similarityKeyByCohort: { 1: 'cs-2026' } }),
    (err) => err instanceof EducationError && err.statusCode === 422 && err.code === 'COHORT_MERGE_FORBIDDEN',
  );
});

test('banned private, journal, individual, and predictive keys are rejected', () => {
  const bannedSamples = [
    { journalText: 'secret' },
    { learning_journals: [] },
    { learnerId: 'u1' },
    { privateNote: 'hidden' },
    { riskScore: 0.9 },
    { predictive_risk: 'high' },
    { metrics: { learnerRank: 1 } },
  ];
  for (const extra of bannedSamples) {
    assert.throws(
      () => suppressAggregateCells([
        { id: 'c1', label: 'Cell', similarityKey: 'pool-a', contributorIds: makeIds('u', 10), value: 3, ...extra },
      ]),
      (err) => err instanceof EducationError && err.statusCode === 422 && err.code === 'PRIVATE_DATA_FORBIDDEN',
    );
  }
});

test('report catalogue allowlist and employer subset enforcement', () => {
  assert.deepEqual(REPORT_ALLOWLIST, [
    REPORT_CODES.COHORT_PULSE_CONFIDENCE,
    REPORT_CODES.COHORT_PULSE_DIFFICULTY,
    REPORT_CODES.COHORT_FEEDBACK_TOPICS,
    REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE,
  ]);
  assert.deepEqual(getCatalogueForRoles(['employer']), [REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE]);
  assert.equal(getCatalogueForRoles(['org_admin']).length, 4);
  assert.equal(getCatalogueForRoles(['learner']).length, 0);
});

test('strict disjoint period parser validates calendar ranges, rejects dateFrom/dateTo, enforces finalized buckets and correctionVersion', () => {
  assert.equal(isoWeeksInYear(2026), 53);
  assert.equal(isoWeeksInYear(2025), 52);

  const month = parsePeriodBucket('2026-11', { now: FIXED_NOW, requireFinalized: true });
  assert.equal(month.bucketType, 'month');
  assert.equal(month.finalized, true);

  const quarter = parsePeriodBucket('2026-Q3', { now: FIXED_NOW, requireFinalized: true });
  assert.equal(quarter.bucketType, 'quarter');

  const week53 = parsePeriodBucket('2026-W53', { now: new Date('2027-02-01T00:00:00Z'), requireFinalized: true });
  assert.equal(week53.bucketType, 'week');

  assert.throws(
    () => parsePeriodBucket('2025-W53', { now: FIXED_NOW }),
    (err) => err.statusCode === 422 && err.code === 'INVALID_PERIOD_BUCKET',
  );
  assert.throws(
    () => parsePeriodBucket('2026-13', { now: FIXED_NOW }),
    (err) => err.statusCode === 422 && err.code === 'INVALID_PERIOD_BUCKET',
  );
  assert.throws(
    () => parsePeriodBucket('2026-12', { now: FIXED_NOW, requireFinalized: true }),
    (err) => err.statusCode === 422 && err.code === 'PERIOD_BUCKET_NOT_FINALIZED',
  );
  assert.throws(
    () => assertDisjointPeriodQuery({ reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, dateFrom: '2026-11-01', dateTo: '2026-11-10' }),
    (err) => err.statusCode === 422 && err.code === 'CUSTOM_DATE_RANGE_FORBIDDEN',
  );

  assert.equal(parseCorrectionVersion(undefined), 1);
  assert.equal(parseCorrectionVersion(2), 2);
  assert.throws(
    () => parseCorrectionVersion(0),
    (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
  );
});

test('regression: defaultLoadCells uses exact migration 006 columns for pulses and feedback topics', async () => {
  const learningPulses = [
    ...makePulses({ cohortId: 50, count: 6, startIndex: 1, confidence: 4, difficulty: 2 }),
    ...makePulses({ cohortId: 50, count: 4, startIndex: 7, confidence: 2, difficulty: 5 }),
    // Outside period should be excluded.
    ...makePulses({ cohortId: 50, count: 5, startIndex: 99, submittedAt: '2026-10-01 00:00:00.000', confidence: 1, difficulty: 5 }),
  ];

  const feedbackSubmissions = [];
  const feedbackLinkages = [];
  for (let i = 1; i <= 10; i += 1) {
    feedbackSubmissions.push({ id: i, organization_id: 10, cohort_id: 50, topic: 'SQL Joins', created_at: '2026-11-12 09:00:00.000' });
    feedbackLinkages.push({ feedback_id: i, sender_user_id: `fb-u-${i}`, linkage_status: 'active' });
  }
  for (let i = 11; i <= 13; i += 1) {
    feedbackSubmissions.push({ id: i, organization_id: 10, cohort_id: 50, topic: 'Exam Timing', created_at: '2026-11-12 09:00:00.000' });
    feedbackLinkages.push({ feedback_id: i, sender_user_id: `fb-u-${i}`, linkage_status: 'active' });
  }
  // Unlinked feedback row must not inflate contributor Set.
  feedbackSubmissions.push({ id: 14, organization_id: 10, cohort_id: 50, topic: 'Exam Timing', created_at: '2026-11-12 09:00:00.000' });
  feedbackLinkages.push({ feedback_id: 14, sender_user_id: null, linkage_status: 'unlinked' });

  const db = createFakeAnalyticsDb({ learningPulses, feedbackSubmissions, feedbackLinkages });
  const service = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    now: () => FIXED_NOW,
  });

  const conf = await service.getReport({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortId: 50 },
    requestId: REQUEST_ID,
  });
  assert.equal(conf.cells.length, 1);
  assert.equal(conf.cells[0].status, 'AVAILABLE');
  assert.equal(conf.cells[0].distinctContributorsCount, 10);
  assert.equal(conf.cells[0].value, 3.2);
  assert.equal(conf.cells[0].metrics.meanConfidence, 3.2);
  assert.equal(conf.cells[0].metrics.responseCount, 10);
  assert.equal('difficultyRate' in conf.cells[0].metrics, false);

  const diff = await service.getReport({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.COHORT_PULSE_DIFFICULTY, periodBucket: '2026-11', cohortId: 50 },
  });
  assert.equal(diff.cells[0].value, 0.4);
  assert.equal(diff.cells[0].metrics.difficultyRate, 0.4);

  const topics = await service.getTopics({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationId: 10,
    query: { periodBucket: '2026-11', cohortId: 50 },
  });
  assert.equal(topics.cells.length, 2);
  // A hidden cell gives away neither the topic a learner typed nor an id made from it.
  assert.equal(/sql|exam|join|timing/i.test(JSON.stringify(topics)), false);
  const examTopic = topics.cells.find((c) => c.suppression === 'primary');
  const sqlTopic = topics.cells.find((c) => c.suppression === 'complementary');
  // Single primary cell ('Exam Timing', 3 < 10) forces complementary suppression on 'SQL Joins' (10 >= 10).
  assert.equal(examTopic.suppression, 'primary');
  assert.equal(examTopic.metrics, null);
  assert.equal(examTopic.distinctContributorsCount, null);
  assert.equal(sqlTopic.suppression, 'complementary');
  assert.equal(sqlTopic.metrics, null);
  assert.equal(sqlTopic.value, null);
});

test('regression: evaluateCompositionLedger blocks org-wide vs single-cohort differencing', async () => {
  const baseUsers = makeIds('u', 11);
  const plusThreeUsers = [...baseUsers, ...makeIds('extra', 3)];

  // Direct check: org-wide ([]) vs single-cohort (['50']) on overlapping period.
  assert.throws(
    () => evaluateCompositionLedger({
      priorQueries: [{ reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: [], periodBucket: '2026-Q4', contributorIds: plusThreeUsers }],
      candidateQuery: { reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: ['50'], periodBucket: '2026-10', contributorIds: baseUsers },
    }),
    (err) => err.statusCode === 422 && err.code === 'PRIVACY_DIFFERENCING_BLOCKED' && !/3|extra/.test(err.message),
  );

  // Reverse direction: single-cohort prior vs org-wide candidate.
  assert.throws(
    () => evaluateCompositionLedger({
      priorQueries: [{ reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: ['50'], periodBucket: '2026-10', contributorIds: baseUsers }],
      candidateQuery: { reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: [], periodBucket: '2026-Q4', contributorIds: plusThreeUsers },
    }),
    (err) => err.statusCode === 422 && err.code === 'PRIVACY_DIFFERENCING_BLOCKED',
  );

  // Wired through executeReport via compositionLedgerProvider.
  const db = createFakeAnalyticsDb({
    learningPulses: makePulses({ cohortId: 50, count: 11 }),
  });
  const service = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    now: () => FIXED_NOW,
    compositionLedgerProvider: async () => [{
      reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
      cohortIds: [],
      periodBucket: '2026-Q4',
      contributorIds: [
        ...Array.from({ length: 11 }, (_, idx) => `pulse-u-50-${idx + 1}`),
        'extra-1',
        'extra-2',
      ],
    }],
  });
  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortId: 50 },
    }),
    (err) => err.statusCode === 422 && err.code === 'PRIVACY_DIFFERENCING_BLOCKED',
  );

  // Disjoint periods remain safe.
  const ok = evaluateCompositionLedger({
    priorQueries: [{ reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: ['50'], periodBucket: '2026-09', contributorIds: baseUsers }],
    candidateQuery: { reportCode: 'COHORT_PULSE_CONFIDENCE', cohortIds: [], periodBucket: '2026-10', contributorIds: plusThreeUsers },
  });
  assert.equal(ok.safe, true);
});

test('regression: string cohortIds parsing and instructor scoping cannot be bypassed', async () => {
  const db = createFakeAnalyticsDb({
    learningPulses: [
      ...makePulses({ cohortId: 50, count: 11, confidence: 4 }),
      ...makePulses({ cohortId: 51, count: 12, confidence: 2 }),
    ],
  });
  const service = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    now: () => FIXED_NOW,
  });

  // Single string ?cohortIds=50 works for assigned instructor (user 2).
  const assigned = await service.getReport({
    authContext: { userId: 2, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortIds: '50' },
  });
  assert.deepEqual(assigned.cells.map((c) => c.id), ['50']);

  // Single string ?cohortIds=51 denied for instructor only assigned to 50.
  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 2, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortIds: '51' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Comma-separated string ?cohortIds=50,51 denied when 51 is unassigned.
  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 2, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortIds: '50,51' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Malformed cohortIds strings never silently drop to [].
  for (const bad of ['   ', 'abc', '50,', ',50']) {
    await assert.rejects(
      () => service.getReport({
        authContext: { userId: 1, tokenVersion: '1' },
        organizationId: 10,
        query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortIds: bad },
      }),
      (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
    );
  }

  // Instructor omitting cohortIds is strictly scoped to assigned cohort 50 (never leaks cohort 51).
  const scoped = await service.getReport({
    authContext: { userId: 2, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11' },
  });
  assert.deepEqual(scoped.cells.map((c) => c.id), ['50']);

  // Instructor with ZERO assignments (user 5) fails closed with 403.
  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 5, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
});

test('analytics service enforces role authz, employer restriction, cross-org 404, and writes minimal audit', async () => {
  const db = createFakeAnalyticsDb({
    learningPulses: [
      ...makePulses({ cohortId: 50, count: 12, confidence: 4 }),
      ...makePulses({ cohortId: 51, count: 11, confidence: 4 }),
    ],
  });
  const service = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    now: () => FIXED_NOW,
  });

  const empReport = await service.getReport({
    authContext: { userId: 3, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE, periodBucket: '2026-11' },
    requestId: REQUEST_ID,
  });
  assert.equal(empReport.meta.roleScope, 'employer');
  assert.deepEqual(Object.keys(empReport.cells[0].metrics).sort(), ['cohortPoolLabel', 'difficultyRate', 'meanConfidence']);

  await assert.rejects(
    () => service.getTopics({
      authContext: { userId: 3, tokenVersion: '1' },
      organizationId: 10,
      query: { periodBucket: '2026-11' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 4, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11' },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  await assert.rejects(
    () => service.getReport({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationId: 999,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11' },
    }),
    (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND',
  );

  assert.equal(db.auditLogs.length, 1);
  assert.equal(db.auditLogs[0].actionCode, 'EDU_ANALYTICS_REPORT_VIEW');
  assert.equal('contributorIds' in db.auditLogs[0].metadata, false);
});

test('regression: persistProposalSnapshot rejects client-supplied metrics/contributors and computes server-side', async () => {
  const suppressedGuard = buildSnapshotSuppressionState({
    contributorIds: makeIds('u', 7),
    metricsPayload: { meanConfidence: 3.1 },
  });
  assert.equal(suppressedGuard.suppressionState, 'primary_suppressed');
  assert.equal(suppressedGuard.metricsPayloadJson, null);

  const visibleDb = createFakeAnalyticsDb({
    learningPulses: makePulses({ cohortId: 50, count: 12, confidence: 5 }),
  });
  const visibleService = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: visibleDb.dbGateway,
    auditWriter: visibleDb.auditWriter,
    now: () => FIXED_NOW,
  });

  // Forged client-supplied fields MUST be rejected with 422.
  for (const forged of [
    { contributorIds: makeIds('fake', 20) },
    { metricsPayload: { meanConfidence: 5.0 } },
    { suppressionState: 'visible' },
    { distinctContributorsCount: 50 },
    { complementarySuppressed: false },
  ]) {
    await assert.rejects(
      () => visibleService.persistProposalSnapshot({
        authContext: { userId: 2, tokenVersion: '1' },
        organizationId: 10,
        payload: {
          reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
          periodBucket: '2026-11',
          programId: 20,
          cohortId: 50,
          ...forged,
        },
      }),
      (err) => err.statusCode === 422 && err.code === 'VALIDATION_ERROR',
    );
  }
  assert.equal(visibleDb.snapshots.length, 0);

  // Server-computed visible snapshot (>= 10 contributors).
  const saved = await visibleService.persistProposalSnapshot({
    authContext: { userId: 2, tokenVersion: '1' },
    organizationId: 10,
    payload: {
      reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
      periodBucket: '2026-11',
      programId: 20,
      cohortId: 50,
    },
    requestId: REQUEST_ID,
  });
  assert.equal(saved.suppressionState, 'visible');
  assert.equal(saved.distinctContributorsCount, 12);
  assert.equal(saved.metricsPayload.meanConfidence, 5);
  assert.equal(visibleDb.snapshots.length, 1);

  // Server-computed primary suppressed snapshot (< 10 contributors).
  const smallDb = createFakeAnalyticsDb({
    learningPulses: makePulses({ cohortId: 50, count: 5, confidence: 2 }),
  });
  const smallService = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: smallDb.dbGateway,
    auditWriter: smallDb.auditWriter,
    now: () => FIXED_NOW,
  });
  const suppressed = await smallService.persistProposalSnapshot({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationId: 10,
    payload: {
      reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
      periodBucket: '2026-11',
      programId: 20,
      cohortId: 50,
    },
  });
  assert.equal(suppressed.suppressionState, 'primary_suppressed');
  assert.equal(suppressed.distinctContributorsCount, null);
  assert.equal(suppressed.metricsPayload, null);
  assert.equal(smallDb.snapshots[0].metrics_payload_json, null);

  // Employer cannot persist snapshots.
  await assert.rejects(
    () => visibleService.persistProposalSnapshot({
      authContext: { userId: 3, tokenVersion: '1' },
      organizationId: 10,
      payload: {
        reportCode: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE,
        periodBucket: '2026-11',
      },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Unassigned instructor cannot persist snapshot for cohort 51.
  await assert.rejects(
    () => visibleService.persistProposalSnapshot({
      authContext: { userId: 2, tokenVersion: '1' },
      organizationId: 10,
      payload: {
        reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
        periodBucket: '2026-11',
        programId: 20,
        cohortId: 51,
      },
    }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  // Audit failure rolls back snapshot insert.
  const failingDb = createFakeAnalyticsDb({
    learningPulses: makePulses({ cohortId: 50, count: 12, confidence: 4 }),
    failAudit: true,
  });
  const failingService = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: failingDb.dbGateway,
    auditWriter: failingDb.auditWriter,
    now: () => FIXED_NOW,
  });
  await assert.rejects(
    () => failingService.persistProposalSnapshot({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationId: 10,
      payload: {
        reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
        periodBucket: '2026-11',
        programId: 20,
        cohortId: 50,
      },
    }),
    /simulated audit write failure/,
  );
  assert.equal(failingDb.snapshots.length, 0);
});

test('Support read-only port contract, sanitizer, and analytics service delegation', async () => {
  // Forbidden port output keys include learning_journals, body, notes, public_id, sender_email, target_recipient_user_id.
  for (const requiredForbidden of [
    'learning_journals',
    'body',
    'notes',
    'public_id',
    'sender_email',
    'target_recipient_user_id',
  ]) {
    assert.equal(
      FORBIDDEN_PORT_OUTPUT_KEYS.includes(requiredForbidden),
      true,
      `Expected ${requiredForbidden} in FORBIDDEN_PORT_OUTPUT_KEYS`,
    );
  }

  // Sanitizer rejects forbidden keys anywhere in port output while allowing cell.contributorIds.
  assert.doesNotThrow(() => sanitizeAggregatePortOutput({
    cells: [{
      id: '50',
      label: 'Alpha',
      similarityKey: 'cs-2026',
      contributorIds: makeIds('u', 10),
      value: 4.2,
      metrics: { cohortPoolLabel: 'Alpha', meanConfidence: 4.2, difficultyRate: 0.1, responseCount: 10 },
    }],
    similarityKeyByCohort: { 50: 'cs-2026' },
  }));

  for (const badField of [
    { learning_journals: ['secret'] },
    { body: 'raw feedback text' },
    { notes: 'private pulse note' },
    { public_id: 'uuid-123' },
    { sender_email: 'a@b.test' },
    { target_recipient_user_id: 99 },
  ]) {
    assert.throws(
      () => sanitizeAggregatePortOutput({
        cells: [{
          id: '50',
          label: 'Alpha',
          similarityKey: 'cs-2026',
          contributorIds: makeIds('u', 10),
          value: 4.2,
          metrics: { ...badField },
        }],
        similarityKeyByCohort: { 50: 'cs-2026' },
      }),
      (err) => err instanceof EducationError && err.statusCode === 422 && err.code === 'PRIVATE_DATA_FORBIDDEN',
    );
  }

  // Direct port execution queries migration 006 tables safely.
  const db = createFakeAnalyticsDb({
    learningPulses: makePulses({ cohortId: 50, count: 10, confidence: 4 }),
  });
  const port = createLearningSupportAggregatePort();
  await db.dbGateway.withTransaction(async (tx) => {
    const out = await port.getAggregateContributorsAndTopics({
      tx,
      organizationId: '10',
      cohortIds: ['50'],
      periodStart: Date.UTC(2026, 10, 1),
      periodEnd: Date.UTC(2026, 11, 1),
      reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
    });
    assert.equal(out.cells.length, 1);
    assert.equal(out.cells[0].metrics.meanConfidence, 4);
  });

  // analytics.service.js delegates to injected learningSupportAggregatePort and sanitizes its return.
  const portCalls = [];
  const customPort = {
    async getAggregateContributorsAndTopics(args) {
      portCalls.push(args);
      return {
        cells: [{
          id: '50',
          label: 'Cohort Alpha',
          similarityKey: 'cs-2026',
          contributorIds: makeIds('p', 12),
          value: 4.5,
          metrics: { meanConfidence: 4.5, responseCount: 12 },
        }],
        similarityKeyByCohort: { 50: 'cs-2026' },
      };
    },
  };
  const serviceWithPort = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    learningSupportAggregatePort: customPort,
    now: () => FIXED_NOW,
  });
  const res = await serviceWithPort.getReport({
    authContext: { userId: 1, tokenVersion: '1' },
    organizationId: 10,
    query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortId: 50 },
  });
  assert.equal(portCalls.length, 1);
  assert.equal(portCalls[0].organizationId, '10');
  assert.deepEqual(portCalls[0].cohortIds, ['50']);
  assert.equal(portCalls[0].reportCode, REPORT_CODES.COHORT_PULSE_CONFIDENCE);
  assert.equal(typeof portCalls[0].periodStart, 'number');
  assert.equal(typeof portCalls[0].periodEnd, 'number');
  assert.equal(res.cells[0].value, 4.5);

  // Compromised port leaking forbidden fields is blocked by analytics.service.js sanitizer.
  const leakyService = createEducationAnalyticsService({
    queryLedger: openLedger,
    dbGateway: db.dbGateway,
    auditWriter: db.auditWriter,
    learningSupportAggregatePort: {
      async getAggregateContributorsAndTopics() {
        return {
          cells: [{
            id: '50',
            label: 'Alpha',
            similarityKey: 'cs-2026',
            contributorIds: makeIds('p', 12),
            value: 4.5,
            metrics: { sender_email: 'leak@example.test', meanConfidence: 4.5 },
          }],
          similarityKeyByCohort: { 50: 'cs-2026' },
        };
      },
    },
    now: () => FIXED_NOW,
  });
  await assert.rejects(
    () => leakyService.getReport({
      authContext: { userId: 1, tokenVersion: '1' },
      organizationId: 10,
      query: { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', cohortId: 50 },
    }),
    (err) => err instanceof EducationError && err.statusCode === 422 && err.code === 'PRIVATE_DATA_FORBIDDEN',
  );
});

test('fails closed: without a working ledger no number is returned or saved', async () => {
  const payload = { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE, periodBucket: '2026-11', programId: 20, cohortId: 50 };
  const broken = { admit: async () => { throw new Error('ledger unavailable'); } };
  for (const [queryLedger, expected] of [[undefined, (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'], [broken, /ledger unavailable/u]]) {
    const db = createFakeAnalyticsDb({ learningPulses: makePulses({ cohortId: 50, count: 12, confidence: 5 }) });
    const service = createEducationAnalyticsService({ queryLedger, dbGateway: db.dbGateway, auditWriter: db.auditWriter, now: () => FIXED_NOW });
    const authContext = { userId: 2, tokenVersion: '1' };
    await assert.rejects(() => service.getReport({ authContext, organizationId: 10, query: { reportCode: payload.reportCode, periodBucket: payload.periodBucket } }), expected);
    await assert.rejects(() => service.persistProposalSnapshot({ authContext, organizationId: 10, payload }), expected);
    assert.equal(db.snapshots.length, 0);
  }
});

test('each person counts once in an average, however often they check in', async () => {
  const learningPulses = [
    ...makePulses({ cohortId: 50, count: 10, startIndex: 1, confidence: 4, difficulty: 2 }),
    // The first person checks in ten more times, unhappily.
    ...Array.from({ length: 10 }, () => makePulses({ cohortId: 50, count: 1, startIndex: 1, confidence: 1, difficulty: 5 })[0]),
  ];
  const db = createFakeAnalyticsDb({ learningPulses });
  const service = createEducationAnalyticsService({ queryLedger: openLedger, dbGateway: db.dbGateway, auditWriter: db.auditWriter, now: () => FIXED_NOW });
  const ask = (reportCode) => service.getReport({ authContext: { userId: 1, tokenVersion: '1' }, organizationId: 10, query: { reportCode, periodBucket: '2026-11', cohortId: 50 } });

  const confidence = await ask(REPORT_CODES.COHORT_PULSE_CONFIDENCE);
  // Nine people at 4; the tenth at 14/11, the mean of one 4 and ten 1s.
  assert.equal(confidence.cells[0].value, Number(((9 * 4 + 14 / 11) / 10).toFixed(2)));
  assert.equal(confidence.calculationMethod, 'per_person');
  const difficulty = await ask(REPORT_CODES.COHORT_PULSE_DIFFICULTY);
  assert.equal(difficulty.cells[0].value, Number((10 / 11 / 10).toFixed(4)));
});
