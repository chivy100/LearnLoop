import { EducationError, fail } from './education-errors.js';
import { MIN_DISTINCT_CONTRIBUTORS } from './suppression-solver.js';

export const REPORT_CODES = Object.freeze({
  COHORT_PULSE_CONFIDENCE: 'COHORT_PULSE_CONFIDENCE',
  COHORT_PULSE_DIFFICULTY: 'COHORT_PULSE_DIFFICULTY',
  COHORT_FEEDBACK_TOPICS: 'COHORT_FEEDBACK_TOPICS',
  ORG_COMPARABLE_COHORT_PULSE: 'ORG_COMPARABLE_COHORT_PULSE',
});

export const REPORT_CATALOGUE = Object.freeze({
  [REPORT_CODES.COHORT_PULSE_CONFIDENCE]: Object.freeze({
    code: REPORT_CODES.COHORT_PULSE_CONFIDENCE,
    label: 'Cohort Pulse Confidence',
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['meanConfidence', 'responseCount', 'distribution']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.COHORT_PULSE_DIFFICULTY]: Object.freeze({
    code: REPORT_CODES.COHORT_PULSE_DIFFICULTY,
    label: 'Cohort Pulse Difficulty',
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['difficultyRate', 'responseCount', 'distribution']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.COHORT_FEEDBACK_TOPICS]: Object.freeze({
    code: REPORT_CODES.COHORT_FEEDBACK_TOPICS,
    label: 'Cohort Feedback Topics',
    allowedRoles: Object.freeze(['instructor', 'org_admin']),
    employerEligible: false,
    employerAllowedFields: Object.freeze([]),
    allowedFields: Object.freeze(['topicCode', 'topicLabel', 'sharePct']),
    granularity: 'cohort',
  }),
  [REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE]: Object.freeze({
    code: REPORT_CODES.ORG_COMPARABLE_COHORT_PULSE,
    label: 'Organization Comparable Cohort Pulse',
    allowedRoles: Object.freeze(['instructor', 'org_admin', 'employer']),
    employerEligible: true,
    employerAllowedFields: Object.freeze(['cohortPoolLabel', 'meanConfidence', 'difficultyRate']),
    allowedFields: Object.freeze(['cohortPoolLabel', 'meanConfidence', 'difficultyRate', 'cohortCount']),
    granularity: 'org_comparable',
  }),
});

export const REPORT_ALLOWLIST = Object.freeze(Object.keys(REPORT_CATALOGUE));

const FORBIDDEN_RANGE_KEYS = new Set([
  'dateFrom',
  'dateTo',
  'from',
  'to',
  'startDate',
  'endDate',
  'dateRange',
  'customRange',
  'window',
  'since',
  'until',
]);

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const QUARTER_PATTERN = /^(\d{4})-Q([1-4])$/;
const ISO_WEEK_PATTERN = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;

export function getReportDefinition(reportCode, { ErrorClass = EducationError } = {}) {
  if (typeof reportCode !== 'string' || !Object.prototype.hasOwnProperty.call(REPORT_CATALOGUE, reportCode)) {
    fail(
      422,
      'INVALID_REPORT_CODE',
      'Requested report code is not in the approved fixed report catalogue',
      [{ field: 'reportCode', issue: 'INVALID_REPORT_CODE', message: 'Report code must be in the approved allowlist' }],
      ErrorClass,
    );
  }
  return REPORT_CATALOGUE[reportCode];
}

export function getCatalogueForRoles(roles = []) {
  const roleSet = new Set(Array.isArray(roles) ? roles : []);
  const hasInternalAccess = roleSet.has('org_admin') || roleSet.has('instructor');
  const hasEmployer = roleSet.has('employer');

  return REPORT_ALLOWLIST.filter((code) => {
    const def = REPORT_CATALOGUE[code];
    if (hasInternalAccess && def.allowedRoles.some((r) => roleSet.has(r))) return true;
    if (hasEmployer && def.employerEligible) {
      return true;
    }
    return false;
  });
}

export function assertRoleAuthorizedForReport(
  reportCode,
  roles = [],
  { ErrorClass = EducationError } = {},
) {
  const def = getReportDefinition(reportCode, { ErrorClass });
  const roleSet = new Set(Array.isArray(roles) ? roles : []);
  const hasInternal = (roleSet.has('org_admin') || roleSet.has('instructor'))
    && def.allowedRoles.some((r) => roleSet.has(r));

  if (hasInternal) {
    return Object.freeze({ definition: def, isEmployerOnly: false });
  }

  if (roleSet.has('employer')) {
    if (!def.employerEligible) {
      fail(403, 'FORBIDDEN', 'Employer role is not authorized for this report', undefined, ErrorClass);
    }
    return Object.freeze({ definition: def, isEmployerOnly: true });
  }

  fail(403, 'FORBIDDEN', 'Role is not authorized for education analytics reports', undefined, ErrorClass);
}

export function filterReportFields(reportCode, metrics, { isEmployerOnly = false, ErrorClass = EducationError } = {}) {
  if (metrics === null || metrics === undefined) return null;
  const def = getReportDefinition(reportCode, { ErrorClass });
  const allowed = new Set(isEmployerOnly ? def.employerAllowedFields : def.allowedFields);
  const filtered = {};
  for (const [key, value] of Object.entries(metrics)) {
    if (allowed.has(key)) {
      filtered[key] = value;
    }
  }
  return Object.freeze(filtered);
}

/**
 * Compute number of ISO-8601 weeks in a Gregorian year (52 or 53).
 */
export function isoWeeksInYear(year) {
  const jan1Day = new Date(Date.UTC(year, 0, 1)).getUTCDay(); // 0=Sun..4=Thu
  const dec31Day = new Date(Date.UTC(year, 11, 31)).getUTCDay();
  return jan1Day === 4 || dec31Day === 4 ? 53 : 52;
}

function isoWeekStartUtc(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4IsoDay = (jan4.getUTCDay() + 6) % 7; // 0=Mon..6=Sun
  const week1MondayMs = jan4.getTime() - jan4IsoDay * 86_400_000;
  return week1MondayMs + (week - 1) * 7 * 86_400_000;
}

export function assertDisjointPeriodQuery(query, { ErrorClass = EducationError } = {}) {
  if (!query || typeof query !== 'object') {
    fail(422, 'VALIDATION_ERROR', 'Query parameters must be an object', undefined, ErrorClass);
  }
  for (const key of Object.keys(query)) {
    if (FORBIDDEN_RANGE_KEYS.has(key)) {
      fail(
        422,
        'CUSTOM_DATE_RANGE_FORBIDDEN',
        'Custom date ranges (dateFrom/dateTo) are forbidden; use a fixed disjoint periodBucket',
        [{ field: key, issue: 'CUSTOM_DATE_RANGE_FORBIDDEN', message: 'Use YYYY-MM, YYYY-Q[1-4], or YYYY-W01..53' }],
        ErrorClass,
      );
    }
  }
}

/**
 * Strict disjoint period bucket parser accepting only YYYY-MM, YYYY-Q[1-4], or YYYY-W01..53.
 * Enforces real calendar bounds (including ISO week 53 validation) and optional finalized-bucket check.
 */
export function parsePeriodBucket(
  periodBucket,
  { now = new Date(), requireFinalized = true, ErrorClass = EducationError } = {},
) {
  if (typeof periodBucket !== 'string' || periodBucket.trim() === '') {
    fail(
      422,
      'INVALID_PERIOD_BUCKET',
      'periodBucket is required and must match YYYY-MM, YYYY-Q[1-4], or YYYY-W01..53',
      [{ field: 'periodBucket', issue: 'INVALID_PERIOD_BUCKET', message: 'Invalid period bucket' }],
      ErrorClass,
    );
  }

  const normalized = periodBucket.trim();
  let bucketType = null;
  let year = 0;
  let startUtc = 0;
  let endUtc = 0;

  let match = MONTH_PATTERN.exec(normalized);
  if (match) {
    year = Number(match[1]);
    const month = Number(match[2]);
    if (year < 2000 || year > 2100) {
      fail(422, 'INVALID_PERIOD_BUCKET', 'periodBucket year out of supported range (2000..2100)', undefined, ErrorClass);
    }
    bucketType = 'month';
    startUtc = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
    endUtc = Date.UTC(year, month, 1, 0, 0, 0, 0);
  } else if ((match = QUARTER_PATTERN.exec(normalized))) {
    year = Number(match[1]);
    const quarter = Number(match[2]);
    if (year < 2000 || year > 2100) {
      fail(422, 'INVALID_PERIOD_BUCKET', 'periodBucket year out of supported range (2000..2100)', undefined, ErrorClass);
    }
    bucketType = 'quarter';
    startUtc = Date.UTC(year, (quarter - 1) * 3, 1, 0, 0, 0, 0);
    endUtc = Date.UTC(year, quarter * 3, 1, 0, 0, 0, 0);
  } else if ((match = ISO_WEEK_PATTERN.exec(normalized))) {
    year = Number(match[1]);
    const week = Number(match[2]);
    if (year < 2000 || year > 2100) {
      fail(422, 'INVALID_PERIOD_BUCKET', 'periodBucket year out of supported range (2000..2100)', undefined, ErrorClass);
    }
    const maxWeeks = isoWeeksInYear(year);
    if (week > maxWeeks) {
      fail(
        422,
        'INVALID_PERIOD_BUCKET',
        `ISO year ${year} does not contain week ${String(week).padStart(2, '0')}`,
        [{ field: 'periodBucket', issue: 'INVALID_CALENDAR_DATE', message: `Year ${year} has ${maxWeeks} ISO weeks` }],
        ErrorClass,
      );
    }
    bucketType = 'week';
    startUtc = isoWeekStartUtc(year, week);
    endUtc = startUtc + 7 * 86_400_000;
  } else {
    fail(
      422,
      'INVALID_PERIOD_BUCKET',
      'periodBucket must match YYYY-MM, YYYY-Q[1-4], or YYYY-W01..53',
      [{ field: 'periodBucket', issue: 'INVALID_PERIOD_BUCKET', message: 'Invalid period bucket format' }],
      ErrorClass,
    );
  }

  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const finalized = Number.isFinite(nowMs) && endUtc <= nowMs;

  if (requireFinalized && !finalized) {
    fail(
      422,
      'PERIOD_BUCKET_NOT_FINALIZED',
      'Unfinalized or in-progress period buckets cannot be exposed as finalized snapshots',
      [{ field: 'periodBucket', issue: 'PERIOD_BUCKET_NOT_FINALIZED', message: 'Period has not ended yet' }],
      ErrorClass,
    );
  }

  return Object.freeze({
    key: normalized,
    bucketType,
    year,
    startUtc,
    endUtc,
    finalized,
  });
}

export function periodsOverlap(a, b) {
  return a.startUtc < b.endUtc && b.startUtc < a.endUtc;
}

export function parseCorrectionVersion(value, { ErrorClass = EducationError } = {}) {
  if (value === undefined || value === null || value === '') return 1;
  const num = typeof value === 'string' && /^[1-9]\d*$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isSafeInteger(num) || num < 1) {
    fail(
      422,
      'VALIDATION_ERROR',
      'correctionVersion must be an integer >= 1',
      [{ field: 'correctionVersion', issue: 'INVALID_CORRECTION_VERSION', message: 'Expected integer >= 1' }],
      ErrorClass,
    );
  }
  return num;
}

function toIdSet(values) {
  const out = new Set();
  if (!values) return out;
  for (const v of values) {
    if (v !== null && v !== undefined && String(v).trim() !== '') {
      out.add(String(v).trim());
    }
  }
  return out;
}

function differenceSize(setA, setB) {
  let count = 0;
  for (const item of setA) {
    if (!setB.has(item)) count += 1;
  }
  return count;
}

function setsIntersect(setA, setB) {
  for (const item of setA) {
    if (setB.has(item)) return true;
  }
  return false;
}

/**
 * Pure composition/differencing ledger evaluator.
 * No hidden in-memory store: callers supply prior query descriptors from their authorized context.
 * Blocks any overlapping query pair where isolating set difference yields 0 < |diff| < minimumDelta.
 */
export function evaluateCompositionLedger({
  priorQueries = [],
  candidateQuery,
  minimumDelta = MIN_DISTINCT_CONTRIBUTORS,
  ErrorClass = EducationError,
} = {}) {
  if (!Array.isArray(priorQueries)) {
    fail(422, 'VALIDATION_ERROR', 'priorQueries must be an array', undefined, ErrorClass);
  }
  if (!candidateQuery || typeof candidateQuery !== 'object') {
    fail(422, 'VALIDATION_ERROR', 'candidateQuery is required', undefined, ErrorClass);
  }
  if (!Number.isInteger(minimumDelta) || minimumDelta < MIN_DISTINCT_CONTRIBUTORS) {
    fail(422, 'VALIDATION_ERROR', `minimumDelta must be an integer >= ${MIN_DISTINCT_CONTRIBUTORS}`, undefined, ErrorClass);
  }

  const candidatePeriod = candidateQuery.period
    ?? parsePeriodBucket(candidateQuery.periodBucket, { requireFinalized: false, ErrorClass });
  const candidateCohorts = toIdSet(candidateQuery.cohortIds);
  const candidateUsers = toIdSet(candidateQuery.contributorIds);

  for (const prior of priorQueries) {
    if (!prior || typeof prior !== 'object') continue;
    const priorPeriod = prior.period
      ?? parsePeriodBucket(prior.periodBucket, { requireFinalized: false, ErrorClass });

    if (!periodsOverlap(priorPeriod, candidatePeriod)) continue;

    const priorCohorts = toIdSet(prior.cohortIds);
    const priorUsers = toIdSet(prior.contributorIds);

    const cohortsOverlap = priorCohorts.size === 0
      || candidateCohorts.size === 0
      || setsIntersect(priorCohorts, candidateCohorts);
    if (!cohortsOverlap) continue;

    const addedCount = differenceSize(candidateUsers, priorUsers);
    const removedCount = differenceSize(priorUsers, candidateUsers);

    // Block if either directional difference isolates fewer than minimumDelta distinct users.
    const unsafeAdd = addedCount > 0 && addedCount < minimumDelta;
    const unsafeRemove = removedCount > 0 && removedCount < minimumDelta;
    if (unsafeAdd || unsafeRemove) {
      fail(
        422,
        'PRIVACY_DIFFERENCING_BLOCKED',
        'Query blocked by privacy differencing guard to prevent isolating a small subgroup',
        undefined,
        ErrorClass,
      );
    }
  }

  return Object.freeze({
    safe: true,
    evaluatedAgainstCount: priorQueries.length,
  });
}
