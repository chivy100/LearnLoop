const PRIVATE_KEYS = new Set(['journal', 'journalText', 'learnerName', 'learnerEmail', 'userId', 'learnerId']);

const FORBIDDEN_SERVER_KEYS = new Set([
  'journal',
  'journaltext',
  'learningjournal',
  'learningjournals',
  'learnername',
  'learneremail',
  'userid',
  'learnerid',
  'contributorids',
  'body',
  'notes',
  'publicid',
  'senderemail',
  'senderuserid',
  'targetrecipientuserid',
  'email',
  'privatenote',
  'privatenotes',
  'rawfeedback',
  'feedbackrestrictedlinkages',
]);

function normalizeKey(key) {
  return String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function assertNoForbiddenKeys(node, seen = new WeakSet()) {
  if (node === null || node === undefined || typeof node !== 'object') return;
  if (seen.has(node)) {
    throw new TypeError('Aggregate cells must not contain circular references');
  }
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === 'object') assertNoForbiddenKeys(item, seen);
    }
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    if (FORBIDDEN_SERVER_KEYS.has(normalizeKey(key))) {
      throw new TypeError(`Aggregate cells must not contain forbidden privacy field "${key}"`);
    }
    if (value && typeof value === 'object') {
      assertNoForbiddenKeys(value, seen);
    }
  }
}

/**
 * Pure fail-closed normalizer for server-screened (`preSuppressed`) aggregate DTOs.
 * - Recursively rejects any forbidden raw/PII/journal/contributorIds key.
 * - Defaults to suppressed=true unless explicit server-visible markers are ALL satisfied
 *   (`suppressed === false && status === 'AVAILABLE' && suppressionState === 'visible'`),
 *   `value` is a finite number, and any supplied `distinctContributorsCount` is a finite number >= minimumContributors.
 */
export function normalizeServerSuppressedCells(cells, { minimumContributors = 10 } = {}) {
  if (!Array.isArray(cells) || !Number.isInteger(minimumContributors) || minimumContributors < 10) {
    throw new TypeError('Cells array and a minimum contributor threshold >= 10 are required');
  }
  return cells.map((cell) => {
    if (!cell || typeof cell !== 'object' || Array.isArray(cell)) {
      throw new TypeError('Aggregate cell must be an object');
    }
    assertNoForbiddenKeys(cell);

    const hasValidDistinctCount = cell.distinctContributorsCount === undefined
      || cell.distinctContributorsCount === null
      || (typeof cell.distinctContributorsCount === 'number'
        && Number.isFinite(cell.distinctContributorsCount)
        && cell.distinctContributorsCount >= minimumContributors);

    const hasExplicitVisibleMarkers = cell.suppressed === false
      && cell.status === 'AVAILABLE'
      && cell.suppressionState === 'visible';

    const hasValidValue = typeof cell.value === 'number' && Number.isFinite(cell.value);

    const suppressed = !(hasExplicitVisibleMarkers && hasValidDistinctCount && hasValidValue);
    const suppression = suppressed
      ? (cell.suppression === 'complementary' || cell.suppressionState === 'complementary_suppressed'
        ? 'complementary'
        : 'primary')
      : null;

    return Object.freeze({
      id: String(cell.id ?? ''),
      label: String(cell.label ?? ''),
      value: suppressed ? null : cell.value,
      suppressed,
      suppression,
    });
  });
}

function assertCell(cell) {
  if (!cell || typeof cell !== 'object' || Array.isArray(cell)) throw new TypeError('Aggregate cell must be an object');
  if (Object.keys(cell).some((key) => PRIVATE_KEYS.has(key))) {
    throw new TypeError('Aggregate cells must not contain learner or journal data');
  }
  if (typeof cell.id !== 'string' || !cell.id || typeof cell.label !== 'string') {
    throw new TypeError('Aggregate cell requires stable id and label');
  }
  if (!Array.isArray(cell.contributorIds) || cell.contributorIds.some((id) => typeof id !== 'string' || !id)) {
    throw new TypeError('Aggregate cell requires internal contributor identifiers');
  }
  if (typeof cell.value !== 'number' || !Number.isFinite(cell.value)) {
    throw new TypeError('Aggregate value must be a finite number');
  }
  if (typeof cell.similarityKey !== 'string' || !cell.similarityKey) {
    throw new TypeError('Aggregate cell requires an approved similarity key');
  }
}

/** Pure display-suppression step. Caller supplies already scoped, comparable aggregate cells. */
export function suppressAggregateCells(cells, { minimumContributors = 10 } = {}) {
  if (!Array.isArray(cells) || !Number.isInteger(minimumContributors) || minimumContributors < 2) {
    throw new TypeError('Cells and a valid minimum contributor threshold are required');
  }
  const ids = new Set();
  const results = cells.map((cell) => {
    assertCell(cell);
    if (ids.has(cell.id)) throw new TypeError('Aggregate cell ids must be unique');
    ids.add(cell.id);
    return {
      id: cell.id,
      label: cell.label,
      similarityKey: cell.similarityKey,
      contributorCount: new Set(cell.contributorIds).size,
      value: cell.value,
      suppressed: new Set(cell.contributorIds).size < minimumContributors,
      suppression: new Set(cell.contributorIds).size < minimumContributors ? 'primary' : null,
    };
  });

  const comparableGroups = new Map();
  results.forEach((row) => {
    const group = comparableGroups.get(row.similarityKey) ?? [];
    group.push(row);
    comparableGroups.set(row.similarityKey, group);
  });
  for (const group of comparableGroups.values()) {
    const primary = group.filter((row) => row.suppression === 'primary');
    if (primary.length === 1) {
      const secondary = group
        .filter((row) => !row.suppressed)
        .sort((a, b) => a.contributorCount - b.contributorCount || a.id.localeCompare(b.id))[0];
      if (secondary) {
        secondary.suppressed = true;
        secondary.suppression = 'complementary';
      }
    }
  }
  return results.map(({ similarityKey: _similarityKey, contributorCount: _count, ...row }) => Object.freeze({
    ...row,
    value: row.suppressed ? null : row.value,
  }));
}
