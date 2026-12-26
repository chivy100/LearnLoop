import { AppError } from '../../shared/errors/app-error.js';
import { parseMysqlUtcDatetime3, toMysqlUtcDatetime3 } from '../../shared/date-helpers.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
const MAX_CURSOR_LENGTH = 512;
const LIMIT_REGEX = /^[1-9]\d{0,2}$/u;
const ID_REGEX = /^[1-9]\d{0,19}$/u;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/u;
const MYSQL_UTC_DATETIME3_REGEX = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/u;
const MYSQL_DATETIME_INPUT_REGEX = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/u;

function invalidPagination(field, message) {
  return new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message: 'Invalid pagination parameter',
    details: [{ field, issue: 'INVALID_PAGINATION', message }],
  });
}

export function parseListPagination(query = {}) {
  const rawLimit = query?.limit;
  let limit = DEFAULT_PAGE_SIZE;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== '') {
    if (typeof rawLimit !== 'string' && typeof rawLimit !== 'number') {
      throw invalidPagination('limit', 'Limit must be an integer between 1 and 100.');
    }
    const text = String(rawLimit).trim();
    if (!LIMIT_REGEX.test(text)) {
      throw invalidPagination('limit', 'Limit must be an integer between 1 and 100.');
    }
    const parsed = Number(text);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PAGE_SIZE) {
      throw invalidPagination('limit', 'Limit must be an integer between 1 and 100.');
    }
    limit = parsed;
  }

  const rawCursor = query?.cursor;
  let cursor = null;
  if (rawCursor !== undefined && rawCursor !== null && rawCursor !== '') {
    if (typeof rawCursor !== 'string' || rawCursor.length > MAX_CURSOR_LENGTH || !BASE64URL_REGEX.test(rawCursor)) {
      throw invalidPagination('cursor', 'Cursor is malformed.');
    }
    cursor = rawCursor;
  }

  return Object.freeze({ limit, cursor });
}

export function normalizeServicePagination(pagination) {
  if (!pagination) return Object.freeze({ limit: DEFAULT_PAGE_SIZE, cursor: null });
  return parseListPagination(pagination);
}

export function encodeCursor(tuple) {
  const encoded = Buffer.from(JSON.stringify(tuple), 'utf8').toString('base64url');
  if (encoded.length > MAX_CURSOR_LENGTH) {
    throw invalidPagination('cursor', 'Cursor exceeds maximum length.');
  }
  return encoded;
}

export function decodeCursor(rawCursor, validator) {
  if (rawCursor === null || rawCursor === undefined) return null;
  if (typeof rawCursor !== 'string' || rawCursor.length === 0 || rawCursor.length > MAX_CURSOR_LENGTH || !BASE64URL_REGEX.test(rawCursor)) {
    throw invalidPagination('cursor', 'Cursor is malformed.');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidPagination('cursor', 'Cursor is malformed.');
  }
  if (!Array.isArray(parsed) || !validator(parsed)) {
    throw invalidPagination('cursor', 'Cursor does not match this list endpoint.');
  }
  return parsed;
}

export function isPositiveIdString(value) {
  return typeof value === 'string' && ID_REGEX.test(value);
}

export function isNonEmptySortString(value, maxLen = 200) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLen;
}

export function isTimestampCursorValue(value) {
  if (typeof value !== 'string' || !MYSQL_UTC_DATETIME3_REGEX.test(value)) return false;
  try {
    parseMysqlUtcDatetime3(value);
    return true;
  } catch {
    return false;
  }
}

export function toCursorTimestamp(value) {
  if (value instanceof Date) return toMysqlUtcDatetime3(value);
  if (typeof value === 'string' && MYSQL_DATETIME_INPUT_REGEX.test(value)) {
    return toMysqlUtcDatetime3(parseMysqlUtcDatetime3(value));
  }
  return toMysqlUtcDatetime3(value);
}

export function isNonNegativeInt(value, max = 65535) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

export function buildCursorPage(rows, limit, cursorExtractor) {
  const hasNext = rows.length > limit;
  const items = hasNext ? rows.slice(0, limit) : rows;
  const nextCursor = hasNext && items.length > 0
    ? encodeCursor(cursorExtractor(items[items.length - 1]))
    : null;
  return Object.freeze({
    items,
    pagination: Object.freeze({
      mode: 'cursor',
      limit,
      hasNext,
      nextCursor,
    }),
  });
}
