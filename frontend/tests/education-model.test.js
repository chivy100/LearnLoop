import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MIN_DISTINCT_CONTRIBUTORS,
  PROPOSAL_STATES,
  PROPOSAL_TRANSITIONS,
  REPORT_ALLOWLIST,
  REPORT_CODES,
  SUPPRESSION_STATES,
  YSWD_STATES,
  assertDisjointPeriodQuery,
  formatSuppressedValue,
  getAllowedNextProposalStates,
  getAllowedReportCodesForRoles,
  getEducationCapabilities,
  getRecentFinalizedPeriodBuckets,
  getSuppressionBadge,
  isCellSuppressed,
  isEmployerReadOnly,
  isoWeeksInYear,
  normalizeRoles,
  summarizeSuppression,
  validatePeriodBucket,
  validateProposalCreate,
  validateProposalTransition,
  validateYswdInput,
} from '../src/api/education-model.js';

const FIXED_NOW = new Date('2026-12-22T00:00:00.000Z');

test('report catalogue constants match backend allowlist', () => {
  assert.equal(MIN_DISTINCT_CONTRIBUTORS, 10);
  assert.deepEqual(REPORT_ALLOWLIST, [
    REPORT_CODES.COHORT_PULSE_CONFIDENCE,
    REPORT_CODES.COHORT_PULSE_DIFFICULTY,
    REPORT_CODES.COHORT_FEEDBACK_TOPICS,
    REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE,
  ]);
});

test('disjoint period validator supports YYYY-MM, YYYY-Q[1-4], YYYY-W01..53 and rejects custom ranges', () => {
  assert.equal(isoWeeksInYear(2026), 53);
  assert.equal(isoWeeksInYear(2025), 52);

  assert.equal(validatePeriodBucket('2026-11', { now: FIXED_NOW }).valid, true);
  assert.equal(validatePeriodBucket('2026-Q3', { now: FIXED_NOW }).valid, true);
  assert.equal(validatePeriodBucket('2026-W50', { now: FIXED_NOW }).valid, true);
  assert.equal(validatePeriodBucket('2026-W53', { now: new Date('2027-02-01T00:00:00Z') }).valid, true);

  assert.equal(validatePeriodBucket('2025-W53', { now: FIXED_NOW }).errorCode, 'INVALID_PERIOD_BUCKET');
  assert.equal(validatePeriodBucket('2026-13', { now: FIXED_NOW }).errorCode, 'INVALID_PERIOD_BUCKET');
  assert.equal(validatePeriodBucket('2026-12', { now: FIXED_NOW, requireFinalized: true }).errorCode, 'PERIOD_BUCKET_NOT_FINALIZED');

  const customRange = assertDisjointPeriodQuery({ dateFrom: '2026-11-01', dateTo: '2026-11-10' });
  assert.equal(customRange.valid, false);
  assert.equal(customRange.errorCode, 'CUSTOM_DATE_RANGE_FORBIDDEN');
  assert.equal(customRange.forbiddenKey, 'dateFrom');

  assert.equal(assertDisjointPeriodQuery({ periodBucket: '2026-11' }).valid, true);

  const presets = getRecentFinalizedPeriodBuckets({ now: FIXED_NOW, count: 3 });
  assert.ok(presets.length >= 4);
  assert.ok(presets.every((p) => validatePeriodBucket(p.key, { now: FIXED_NOW, requireFinalized: true }).valid));
});

test('suppression display helpers never expose suppressed values', () => {
  const visible = { id: '50', label: 'Alpha', value: 3.9, suppressed: false, suppressionState: SUPPRESSION_STATES.VISIBLE };
  const primary = { id: '51', label: 'Beta', value: null, suppressed: true, suppression: 'primary', suppressionState: SUPPRESSION_STATES.PRIMARY };
  const comp = { id: '52', label: 'Gamma', value: 4.1, suppressed: true, suppression: 'complementary', suppressionState: SUPPRESSION_STATES.COMPLEMENTARY };

  assert.equal(isCellSuppressed(visible), false);
  assert.equal(isCellSuppressed(primary), true);
  assert.equal(isCellSuppressed(comp), true);

  assert.equal(formatSuppressedValue(visible, { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE }), '3.90');
  assert.equal(formatSuppressedValue(comp, { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE }), '—');
  assert.equal(formatSuppressedValue({ ...visible, value: 0.35 }, { reportCode: REPORT_CODES.COHORT_PULSE_DIFFICULTY }), '35.0%');
  assert.equal(formatSuppressedValue({ ...visible, value: 62.5 }, { reportCode: REPORT_CODES.COHORT_FEEDBACK_TOPICS }), '62.5%');

  assert.equal(getSuppressionBadge(primary).label, 'Chưa đủ dữ liệu (< 10 người đóng góp)');
  assert.equal(getSuppressionBadge(comp).label, 'Đã ẩn (bảo vệ quyền riêng tư)');
  assert.equal(getSuppressionBadge(visible).label, 'Khả dụng');
  assert.doesNotMatch(getSuppressionBadge(comp).description, /4\.1/);
  assert.doesNotMatch(getSuppressionBadge(primary).description, /null/);

  const summary = summarizeSuppression([visible, primary, comp]);
  assert.deepEqual(summary, {
    totalCells: 3,
    visibleCells: 1,
    suppressedCells: 2,
    primarySuppressed: 1,
    complementarySuppressed: 1,
    hasSuppressed: true,
  });

  // fail-closed when suppressionState is missing, empty, or unrecognized.
  for (const invalidCell of [
    null,
    undefined,
    { id: '1', label: 'Missing state', value: 4.5 },
    { id: '2', label: 'Null state', value: 4.5, suppressionState: null },
    { id: '3', label: 'Empty state', value: 4.5, suppressionState: '' },
    { id: '4', label: 'Generic suppressed', value: 4.5, suppressionState: 'suppressed' },
    { id: '5', label: 'Unknown state', value: 4.5, suppressionState: 'partial_hidden' },
    { id: '6', label: 'String suppressed', value: 4.5, suppressionState: 'visible', suppressed: 'false' },
    { id: '7', label: 'Bad status', value: 4.5, suppressionState: 'visible', status: 'UNKNOWN' },
  ]) {
    assert.equal(isCellSuppressed(invalidCell), true);
    assert.equal(formatSuppressedValue(invalidCell, { reportCode: REPORT_CODES.COHORT_PULSE_CONFIDENCE }), '—');
  }
});

test('8-state proposal lifecycle and mandatory fields validator', () => {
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
  assert.deepEqual(getAllowedNextProposalStates('rejected'), []);
  assert.deepEqual(getAllowedNextProposalStates('outcome_reviewed'), []);
  assert.deepEqual(getAllowedNextProposalStates('under_review'), ['approved', 'rejected', 'deferred']);

  assert.equal(validateProposalCreate({ title: '', problemSummary: 'P', evidenceSummary: 'E' }).valid, false);
  assert.equal(validateProposalCreate({ title: 'T', problemSummary: 'P', evidenceSummary: 'E', cohortId: '50' }).valid, true);
  assert.equal(validateProposalCreate({ title: 'T', problemSummary: 'P', evidenceSummary: 'E', aggregateSnapshotId: 'abc' }).valid, false);

  // Illegal skip draft -> approved.
  assert.equal(validateProposalTransition({ currentStatus: 'draft', nextStatus: 'approved', ownerUserId: '2' }).valid, false);

  // Mandatory fields per target status.
  assert.ok(validateProposalTransition({ currentStatus: 'under_review', nextStatus: 'approved' }).errors.ownerUserId);
  assert.equal(validateProposalTransition({ currentStatus: 'under_review', nextStatus: 'approved', ownerUserId: '2' }).valid, true);

  assert.ok(validateProposalTransition({ currentStatus: 'under_review', nextStatus: 'rejected' }).errors.decisionReason);
  assert.ok(validateProposalTransition({ currentStatus: 'under_review', nextStatus: 'deferred' }).errors.decisionReason);
  assert.equal(validateProposalTransition({ currentStatus: 'under_review', nextStatus: 'deferred', decisionReason: 'Next term' }).valid, true);

  assert.ok(validateProposalTransition({ currentStatus: 'in_progress', nextStatus: 'implemented' }).errors.implementationNote);
  assert.equal(validateProposalTransition({ currentStatus: 'in_progress', nextStatus: 'implemented', implementationNote: 'Done' }).valid, true);

  const outcomeMissing = validateProposalTransition({ currentStatus: 'implemented', nextStatus: 'outcome_reviewed' });
  assert.ok(outcomeMissing.errors.implementationNote);
  assert.ok(outcomeMissing.errors.outcomeSummary);
  assert.equal(
    validateProposalTransition({
      currentStatus: 'implemented',
      nextStatus: 'outcome_reviewed',
      implementationNote: 'Done',
      outcomeSummary: 'Improved next period',
    }).valid,
    true,
  );
});

test('4-state YSWD validator enforces actionOrReason for action_taken and not_implemented', () => {
  assert.deepEqual(YSWD_STATES, ['received', 'under_review', 'action_taken', 'not_implemented']);
  assert.equal(validateYswdInput({ summaryHeadline: 'More labs', status: 'received' }).valid, true);
  assert.equal(validateYswdInput({ summaryHeadline: 'More labs', status: 'action_taken' }).valid, false);
  assert.equal(validateYswdInput({ summaryHeadline: 'More labs', status: 'not_implemented' }).valid, false);
  assert.equal(validateYswdInput({ summaryHeadline: 'More labs', status: 'action_taken', actionOrReason: 'Published labs' }).valid, true);
  assert.equal(validateYswdInput({ summaryHeadline: 'More labs', status: 'not_implemented', actionOrReason: 'Policy conflict' }).valid, true);
});

test('role normalization and employer read-only capability helpers', () => {
  assert.deepEqual(normalizeRoles(['EMPLOYER', 'employer']), ['employer']);
  assert.equal(isEmployerReadOnly(['EMPLOYER']), true);
  assert.equal(isEmployerReadOnly(['employer', 'instructor']), false);
  assert.deepEqual(getAllowedReportCodesForRoles(['EMPLOYER']), [REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE]);
  assert.equal(getAllowedReportCodesForRoles(['ORG_ADMIN']).length, 4);
  assert.equal(getAllowedReportCodesForRoles(['LEARNER']).length, 0);

  const empCaps = getEducationCapabilities(['EMPLOYER']);
  assert.equal(empCaps.isEmployerReadOnly, true);
  assert.equal(empCaps.canViewAnalytics, true);
  assert.equal(empCaps.canViewTopics, false);
  assert.equal(empCaps.canPersistSnapshots, false);
  assert.equal(empCaps.canViewProposals, false);
  assert.equal(empCaps.canMutateProposals, false);
  assert.equal(empCaps.canViewYswd, true);
  assert.equal(empCaps.canMutateYswd, false);

  const staffCaps = getEducationCapabilities(['INSTRUCTOR']);
  assert.equal(staffCaps.isEmployerReadOnly, false);
  assert.equal(staffCaps.canPersistSnapshots, true);
  assert.equal(staffCaps.canMutateProposals, true);
  assert.equal(staffCaps.canMutateYswd, true);
});
