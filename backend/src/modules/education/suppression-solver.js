import { EducationError, fail } from './education-errors.js';

export const MIN_DISTINCT_CONTRIBUTORS = 10;

export const SUPPRESSION_STATES = Object.freeze({
  VISIBLE: 'visible',
  PRIMARY: 'primary_suppressed',
  COMPLEMENTARY: 'complementary_suppressed',
});

const BANNED_EXACT_KEYS = new Set([
  'journal',
  'journaltext',
  'learningjournal',
  'learningjournals',
  'privatenote',
  'privatenotes',
  'learnername',
  'learneremail',
  'userid',
  'learnerid',
  'contributoruserid',
  'senderid',
  'senderuserid',
  'individualid',
  'individualscore',
  'feedbackrestrictedlinkages',
  'rawfeedback',
  'email',
  'body',
  'verbatim',
  'predictiverisk',
  'riskscore',
  'dropoutrisk',
  'learnerrank',
  'ranking',
  'password',
  'token',
  'secret',
]);

const BANNED_KEY_PATTERN = /(?:learning_?journal|private_?note|restricted_?linkage|predictive_?risk|dropout_?risk|risk_?score|learner_?rank|learner_?(?:id|name|email)|sender_?(?:id|user_?id)|individual_?(?:id|score)|password|secret|verbatim)/i;

function normalizeKey(key) {
  return String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();
}

export function isBannedPrivacyKey(key) {
  if (typeof key !== 'string') return false;
  return BANNED_EXACT_KEYS.has(normalizeKey(key)) || BANNED_KEY_PATTERN.test(key);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively reject banned private/journal/individual/predictive keys.
 * Caller may pass ignoreTopLevelKeys (e.g., ['contributorIds']) for internal input screening only.
 */
export function assertNoBannedKeys(
  value,
  { ErrorClass = EducationError, ignoreTopLevelKeys = [], context = 'aggregate data' } = {},
) {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  const ignored = new Set(ignoreTopLevelKeys);
  const seen = new WeakSet();

  const walk = (node, depth) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (seen.has(node)) {
      fail(422, 'VALIDATION_ERROR', `Circular reference rejected in ${context}`, undefined, ErrorClass);
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object') walk(item, depth + 1);
      }
      return;
    }

    if (!isPlainObject(node)) {
      fail(422, 'VALIDATION_ERROR', `Non-plain object rejected in ${context}`, undefined, ErrorClass);
    }

    for (const [key, val] of Object.entries(node)) {
      if (depth === 0 && ignored.has(key)) continue;
      if (isBannedPrivacyKey(key)) {
        fail(
          422,
          'PRIVATE_DATA_FORBIDDEN',
          `Forbidden private, journal, individual, or predictive field rejected in ${context}`,
          [{ field: key, issue: 'FORBIDDEN_PRIVACY_KEY', message: 'Field is banned in education aggregate payloads' }],
          ErrorClass,
        );
      }
      if (val && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  };

  walk(value, 0);
  return value;
}

/**
 * Count distinct contributors using a Set — never raw row count.
 */
export function countDistinctContributors(contributorIds, { ErrorClass = EducationError } = {}) {
  if (!Array.isArray(contributorIds)) {
    fail(422, 'VALIDATION_ERROR', 'contributorIds must be an array of internal identifiers', undefined, ErrorClass);
  }
  const unique = new Set();
  for (const id of contributorIds) {
    if (typeof id === 'string') {
      const trimmed = id.trim();
      if (!trimmed) {
        fail(422, 'VALIDATION_ERROR', 'contributorIds must not contain empty identifiers', undefined, ErrorClass);
      }
      unique.add(trimmed);
    } else if ((typeof id === 'number' && Number.isSafeInteger(id) && id > 0) || (typeof id === 'bigint' && id > 0n)) {
      unique.add(String(id));
    } else {
      fail(422, 'VALIDATION_ERROR', 'contributorIds must contain only non-empty string or positive integer identifiers', undefined, ErrorClass);
    }
  }
  return unique.size;
}

/**
 * Anti-cohort-merging guard: refuse combining cohorts unless all share an approved non-empty similarityKey.
 */
export function assertNoCohortMerging({
  cohortIds,
  similarityKeyByCohort,
  ErrorClass = EducationError,
} = {}) {
  if (!Array.isArray(cohortIds)) {
    fail(422, 'VALIDATION_ERROR', 'cohortIds must be an array', undefined, ErrorClass);
  }
  const uniqueCohorts = Array.from(new Set(cohortIds.map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueCohorts.length <= 1) return null;

  if (!similarityKeyByCohort || typeof similarityKeyByCohort !== 'object') {
    fail(
      422,
      'COHORT_MERGE_FORBIDDEN',
      'Combining multiple cohorts requires verified similarity keys',
      undefined,
      ErrorClass,
    );
  }

  let sharedKey = null;
  for (const cohortId of uniqueCohorts) {
    const key = similarityKeyByCohort instanceof Map
      ? similarityKeyByCohort.get(cohortId)
      : similarityKeyByCohort[cohortId];
    if (typeof key !== 'string' || key.trim() === '') {
      fail(
        422,
        'COHORT_MERGE_FORBIDDEN',
        'Cannot merge cohorts lacking an approved similarityPoolKey',
        undefined,
        ErrorClass,
      );
    }
    const normalized = key.trim();
    if (sharedKey === null) {
      sharedKey = normalized;
    } else if (sharedKey !== normalized) {
      fail(
        422,
        'COHORT_MERGE_FORBIDDEN',
        'Cannot merge unrelated cohorts to bypass aggregate privacy thresholds',
        undefined,
        ErrorClass,
      );
    }
  }
  return sharedKey;
}

function assertCell(cell, ErrorClass) {
  if (!isPlainObject(cell)) {
    fail(422, 'VALIDATION_ERROR', 'Aggregate cell must be a plain object', undefined, ErrorClass);
  }
  assertNoBannedKeys(cell, {
    ErrorClass,
    ignoreTopLevelKeys: ['contributorIds'],
    context: 'aggregate cell',
  });
  if (typeof cell.id !== 'string' || !cell.id.trim() || typeof cell.label !== 'string') {
    fail(422, 'VALIDATION_ERROR', 'Aggregate cell requires non-empty string id and label', undefined, ErrorClass);
  }
  if (typeof cell.similarityKey !== 'string' || !cell.similarityKey.trim()) {
    fail(422, 'VALIDATION_ERROR', 'Aggregate cell requires an approved similarityKey', undefined, ErrorClass);
  }
  if (typeof cell.value !== 'number' || !Number.isFinite(cell.value)) {
    fail(422, 'VALIDATION_ERROR', 'Aggregate cell value must be a finite number', undefined, ErrorClass);
  }
  if (cell.metrics !== undefined && cell.metrics !== null) {
    if (!isPlainObject(cell.metrics)) {
      fail(422, 'VALIDATION_ERROR', 'Aggregate cell metrics must be a plain object or null', undefined, ErrorClass);
    }
    assertNoBannedKeys(cell.metrics, { ErrorClass, context: 'aggregate cell metrics' });
  }
}

/**
 * Primary (distinct contributors < N) and complementary suppression per similarityKey.
 * Mirrors frontend/src/features/education/suppression.js semantics and never leaks contributorIds
 * or exact suppressed counts.
 *
 * When a similarityKey group has:
 * - exactly 1 primary suppressed cell -> hides the smallest visible cell in the same group.
 * - multiple primary suppressed cells whose combined distinct sum is 0 < sum < N -> hides
 *   smallest visible cell(s) in the same group until margin >= N (so Total - Visible >= N).
 * Groups with no visible cells remain primary-only without affecting other similarityKey groups.
 */
export function suppressAggregateCells(
  cells,
  { minimumContributors = MIN_DISTINCT_CONTRIBUTORS, ErrorClass = EducationError } = {},
) {
  if (!Array.isArray(cells)) {
    fail(422, 'VALIDATION_ERROR', 'cells must be an array', undefined, ErrorClass);
  }
  if (!Number.isInteger(minimumContributors) || minimumContributors < MIN_DISTINCT_CONTRIBUTORS) {
    fail(
      422,
      'VALIDATION_ERROR',
      `minimumContributors must be an integer >= ${MIN_DISTINCT_CONTRIBUTORS}`,
      undefined,
      ErrorClass,
    );
  }

  const seenIds = new Set();
  const working = cells.map((cell) => {
    assertCell(cell, ErrorClass);
    if (seenIds.has(cell.id)) {
      fail(422, 'VALIDATION_ERROR', 'Aggregate cell ids must be unique', undefined, ErrorClass);
    }
    seenIds.add(cell.id);
    const distinctCount = countDistinctContributors(cell.contributorIds, { ErrorClass });
    const isPrimary = distinctCount < minimumContributors;
    return {
      id: cell.id,
      label: cell.label,
      similarityKey: cell.similarityKey.trim(),
      distinctCount,
      value: cell.value,
      metrics: cell.metrics ?? null,
      suppressed: isPrimary,
      suppression: isPrimary ? 'primary' : null,
      suppressionState: isPrimary ? SUPPRESSION_STATES.PRIMARY : SUPPRESSION_STATES.VISIBLE,
    };
  });

  const groups = new Map();
  for (const row of working) {
    const group = groups.get(row.similarityKey) ?? [];
    group.push(row);
    groups.set(row.similarityKey, group);
  }

  for (const group of groups.values()) {
    const primaryRows = group.filter((row) => row.suppression === 'primary');
    if (primaryRows.length === 0) continue;

    const visibleSorted = group
      .filter((row) => !row.suppressed)
      .sort((a, b) => a.distinctCount - b.distinctCount || a.id.localeCompare(b.id));

    if (visibleSorted.length === 0) continue;

    if (primaryRows.length === 1) {
      const secondary = visibleSorted[0];
      secondary.suppressed = true;
      secondary.suppression = 'complementary';
      secondary.suppressionState = SUPPRESSION_STATES.COMPLEMENTARY;
    } else {
      let suppressedSum = primaryRows.reduce((sum, row) => sum + row.distinctCount, 0);
      if (suppressedSum > 0 && suppressedSum < minimumContributors) {
        for (const secondary of visibleSorted) {
          secondary.suppressed = true;
          secondary.suppression = 'complementary';
          secondary.suppressionState = SUPPRESSION_STATES.COMPLEMENTARY;
          suppressedSum += secondary.distinctCount;
          if (suppressedSum >= minimumContributors) break;
        }
      }
    }
  }

  return working.map((row) => Object.freeze({
    id: row.id,
    label: row.label,
    value: row.suppressed ? null : row.value,
    metrics: row.suppressed ? null : row.metrics,
    distinctContributorsCount: row.suppressed ? null : row.distinctCount,
    suppressed: row.suppressed,
    suppression: row.suppression,
    suppressionState: row.suppressionState,
    status: row.suppressed ? 'INSUFFICIENT_DATA' : 'AVAILABLE',
  }));
}

/**
 * Compute suppression fields for aggregate_snapshots rows matching DDL chk_ags_suppression_guard:
 * - visible => distinct_contributors_count >= 10 AND metrics_payload_json IS NOT NULL
 * - primary_suppressed | complementary_suppressed => metrics_payload_json IS NULL
 */
export function buildSnapshotSuppressionState({
  contributorIds,
  metricsPayload = null,
  complementarySuppressed = false,
  minimumContributors = MIN_DISTINCT_CONTRIBUTORS,
  ErrorClass = EducationError,
} = {}) {
  if (!Number.isInteger(minimumContributors) || minimumContributors < MIN_DISTINCT_CONTRIBUTORS) {
    fail(
      422,
      'VALIDATION_ERROR',
      `minimumContributors must be an integer >= ${MIN_DISTINCT_CONTRIBUTORS}`,
      undefined,
      ErrorClass,
    );
  }
  const distinctCount = countDistinctContributors(contributorIds, { ErrorClass });

  if (complementarySuppressed) {
    return Object.freeze({
      distinctContributorsCount: distinctCount,
      suppressionState: SUPPRESSION_STATES.COMPLEMENTARY,
      metricsPayload: null,
      metricsPayloadJson: null,
    });
  }

  if (distinctCount < minimumContributors) {
    return Object.freeze({
      distinctContributorsCount: distinctCount,
      suppressionState: SUPPRESSION_STATES.PRIMARY,
      metricsPayload: null,
      metricsPayloadJson: null,
    });
  }

  if (!isPlainObject(metricsPayload)) {
    fail(
      422,
      'VALIDATION_ERROR',
      'Visible aggregate snapshot requires a non-null plain metricsPayload object',
      undefined,
      ErrorClass,
    );
  }
  assertNoBannedKeys(metricsPayload, { ErrorClass, context: 'aggregate snapshot metricsPayload' });

  return Object.freeze({
    distinctContributorsCount: distinctCount,
    suppressionState: SUPPRESSION_STATES.VISIBLE,
    metricsPayload: Object.freeze({ ...metricsPayload }),
    metricsPayloadJson: JSON.stringify(metricsPayload),
  });
}
