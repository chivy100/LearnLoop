import { AppError } from '../../shared/errors/app-error.js';

export const MARKET_IMPORT_CANONICAL_FIELDS = Object.freeze([
  'title',
  'company',
  'role',
  'level',
  'location',
  'skills_raw',
  'collected_at',
  'source_published_at',
  'external_ref',
  'description',
]);

const CANONICAL_FIELDS = new Set(MARKET_IMPORT_CANONICAL_FIELDS);
export const MARKET_IMPORT_SKIP_TARGET = '__skip__';
const FIELD_ALIASES = new Map([
  ['company_name', 'company'],
  ['ingested_at', 'collected_at'],
  ['posted_at', 'source_published_at'],
  ['provenance_url', 'external_ref'],
  ['skip', MARKET_IMPORT_SKIP_TARGET],
  ['ignore', MARKET_IMPORT_SKIP_TARGET],
  ['__skip__', MARKET_IMPORT_SKIP_TARGET],
]);

function invalidMapping(message, field = 'mapping') {
  return new AppError({
    statusCode: 422,
    code: 'CSV_MAPPING_INVALID',
    message,
    details: [{ field, issue: 'CSV_MAPPING_INVALID', message }],
  });
}

/** Resolve only approved column names and documented aliases. */
export function canonicalizeMarketImportTarget(value) {
  if (typeof value !== 'string') throw invalidMapping('CSV mapping target is invalid');
  const target = value.normalize('NFC').trim();
  const canonical = FIELD_ALIASES.get(target) ?? target;
  if (canonical === MARKET_IMPORT_SKIP_TARGET) return MARKET_IMPORT_SKIP_TARGET;
  if (!CANONICAL_FIELDS.has(canonical)) throw invalidMapping('CSV mapping target is not supported');
  return canonical;
}

/**
 * Validate a complete one-to-one mapping for the parser's exact headers.
 * This intentionally does not invent required-field or business-rule policy;
 * those rules must be sourced from the approved import contract.
 */
export function normalizeMarketImportMapping({ headers, mapping } = {}) {
  if (!Array.isArray(headers) || headers.length === 0 || headers.some((header) => typeof header !== 'string')) {
    throw invalidMapping('CSV headers are invalid', 'file');
  }
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping) || Object.getPrototypeOf(mapping) !== Object.prototype) {
    throw invalidMapping('CSV mapping must be an object');
  }

  const normalizedHeaders = headers.map((header) => header.normalize('NFC').trim());
  if (normalizedHeaders.some((header) => header.length === 0)
    || new Set(normalizedHeaders.map((header) => header.toLocaleLowerCase('en-US'))).size !== normalizedHeaders.length) {
    throw invalidMapping('CSV headers must be non-empty and unique', 'file');
  }
  const keys = Object.keys(mapping);
  if (keys.length !== headers.length || headers.some((header) => !Object.hasOwn(mapping, header))) {
    throw invalidMapping('Every CSV header must have exactly one explicit mapping');
  }
  if (keys.some((key) => !headers.includes(key))) {
    throw invalidMapping('CSV mapping contains a header that is not present in the file');
  }

  const normalized = Object.create(null);
  const usedTargets = new Set();
  for (const header of headers) {
    const target = canonicalizeMarketImportTarget(mapping[header]);
    if (target !== MARKET_IMPORT_SKIP_TARGET) {
      if (usedTargets.has(target)) throw invalidMapping('Each canonical market field can be mapped only once');
      usedTargets.add(target);
    }
    normalized[header] = target;
  }
  return Object.freeze(normalized);
}

/** Map already parsed logical CSV rows without coercing or mutating cell content. */
export function mapMarketImportRows({ headers, rows, mapping } = {}) {
  const normalizedMapping = normalizeMarketImportMapping({ headers, mapping });
  if (!Array.isArray(rows)) throw invalidMapping('Parsed CSV rows are invalid', 'file');
  return Object.freeze(rows.map((row) => {
    if (!Array.isArray(row) || row.length !== headers.length) {
      throw invalidMapping('CSV rows must match the mapped header width', 'file');
    }
    const record = Object.create(null);
    for (let index = 0; index < headers.length; index += 1) {
      const target = normalizedMapping[headers[index]];
      if (target === MARKET_IMPORT_SKIP_TARGET) continue;
      record[target] = row[index];
    }
    return Object.freeze(record);
  }));
}
