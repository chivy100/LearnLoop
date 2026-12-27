import { createHash } from 'node:crypto';
import { isValidCalendarDateString, toMysqlUtcDatetime3 } from '../../shared/date-helpers.js';

const TRACKING_PARAMETERS = new Set([
  'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid',
]);

function rowError(code, field, message) {
  return Object.freeze({ code, field, message });
}

/** Normalize only URL identity components known not to identify a posting. */
export function canonicalizeImportPostingUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    const normalized = key.toLowerCase();
    if (TRACKING_PARAMETERS.has(normalized) || normalized.startsWith('utm_')) url.searchParams.delete(key);
  }
  return url.toString();
}

export function createImportPostingFingerprint(canonicalUrl) {
  if (typeof canonicalUrl !== 'string' || !canonicalUrl) {
    throw new TypeError('A canonical posting URL is required');
  }
  return createHash('sha256')
    .update('learnloop:market-posting-url:v1\n', 'utf8')
    .update(canonicalUrl.toLowerCase(), 'utf8')
    .digest('hex');
}

function contentFingerprint(row) {
  const content = {
    title: row.title?.trim() ?? '',
    role: row.role?.trim() ?? '',
    level: row.level?.trim() ?? '',
    location: row.location?.trim() ?? '',
    skills_raw: row.skills_raw?.trim() ?? '',
    collected_at: row.collected_at?.trim() ?? '',
    source_published_at: row.source_published_at?.trim() ?? '',
    description: row.description?.trim() ?? '',
  };
  return createHash('sha256').update(JSON.stringify(content), 'utf8').digest('hex');
}

/**
 * Strictly parse an import timestamp into MySQL UTC DATETIME(3) format without JS Date rollover.
 * Accepts valid Gregorian calendar dates (`YYYY-MM-DD`, mapped to UTC midnight) to preserve
 * the existing CSV import date contract, or strict ISO-8601 instants with explicit Z/offset.
 */
export function parseImportTimestampToMysqlUtc3(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isValidCalendarDateString(trimmed)) {
    return `${trimmed} 00:00:00.000`;
  }
  try {
    return toMysqlUtcDatetime3(trimmed);
  } catch {
    return null;
  }
}

/**
 * Validate only facts supported by the import/schema contract. `external_ref` is
 * the approved provenance URL field; it is never fetched and is retained as the
 * stable source-scoped identity. No title or fuzzy comparison is used.
 */
export function validateMarketImportRow(mapped) {
  const errors = [];
  const title = typeof mapped?.title === 'string' ? mapped.title.trim() : '';
  if (!title) errors.push(rowError('REQUIRED_FIELD', 'title', 'Title is required'));
  else if ([...title].length > 255) errors.push(rowError('FIELD_TOO_LONG', 'title', 'Title exceeds 255 characters'));

  const canonicalUrl = canonicalizeImportPostingUrl(mapped?.external_ref);
  if (!canonicalUrl) errors.push(rowError('STABLE_IDENTIFIER_REQUIRED', 'external_ref', 'A valid HTTP or HTTPS source URL is required as a stable identifier'));
  else if (Buffer.byteLength(canonicalUrl, 'utf8') > 500) errors.push(rowError('FIELD_TOO_LONG', 'external_ref', 'Source URL exceeds 500 bytes'));

  const collectedAt = mapped?.collected_at;
  const sourcePublishedAt = mapped?.source_published_at;
  if (collectedAt && !parseImportTimestampToMysqlUtc3(collectedAt)) {
    errors.push(rowError('INVALID_TIMESTAMP', 'collected_at', 'Collected timestamp is invalid'));
  }
  if (sourcePublishedAt && !parseImportTimestampToMysqlUtc3(sourcePublishedAt)) {
    errors.push(rowError('INVALID_TIMESTAMP', 'source_published_at', 'Published timestamp is invalid'));
  }

  return Object.freeze({
    valid: errors.length === 0,
    errors: Object.freeze(errors),
    canonicalUrl,
    contentFingerprint: errors.length === 0 ? contentFingerprint(mapped) : null,
    urlFingerprint: errors.length === 0 ? createImportPostingFingerprint(canonicalUrl) : null,
  });
}

/** Assign in-file duplicate outcomes without choosing a winner for conflicts. */
export function classifyInFileImportRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Import rows must be an array');
  const groups = new Map();
  rows.forEach((row, index) => {
    if (!row.validation.valid) return;
    const key = row.validation.canonicalUrl.toLowerCase();
    const indexes = groups.get(key) ?? [];
    indexes.push(index);
    groups.set(key, indexes);
  });

  const classified = rows.map((row) => ({ ...row }));
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue;
    const signatures = new Set(indexes.map((index) => rows[index].validation.contentFingerprint));
    if (signatures.size > 1) {
      for (const index of indexes) classified[index] = {
        ...classified[index], status: 'duplicate_conflict',
        errors: [...classified[index].errors, rowError('DUPLICATE_CONFLICT', 'external_ref', 'Rows with the same source URL contain conflicting content')],
      };
    } else {
      for (const index of indexes.slice(1)) classified[index] = {
        ...classified[index], status: 'duplicate_in_file',
        errors: [...classified[index].errors, rowError('DUPLICATE_IN_FILE', 'external_ref', 'Equivalent posting already appears earlier in this file')],
      };
    }
  }
  return Object.freeze(classified.map((row) => Object.freeze({ ...row, errors: Object.freeze(row.errors) })));
}
