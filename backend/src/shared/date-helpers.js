import { AppError } from './errors/app-error.js';

const CALENDAR_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const STRICT_UTC_ISO_Z_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const ISO_UTC_OR_OFFSET_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|z|([+-])(\d{2}):(\d{2}))$/;
const MYSQL_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;

function buildStrictUtcEpochMs({ year, month, day, hour, minute, second, ms }) {
  if (
    year < 1000 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59 ||
    ms < 0 ||
    ms > 999
  ) {
    return null;
  }

  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  if (
    Number.isNaN(probe.getTime()) ||
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    probe.getUTCHours() !== hour ||
    probe.getUTCMinutes() !== minute ||
    probe.getUTCSeconds() !== second ||
    probe.getUTCMilliseconds() !== ms
  ) {
    return null;
  }

  return probe.getTime();
}

/**
 * Strictly parse an ISO-8601 UTC timestamp ending with uppercase `Z` without JS Date rollover (returns epoch ms or null).
 */
export function parseStrictUtcIsoZTimestampMs(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  const match = STRICT_UTC_ISO_Z_REGEX.exec(trimmed);
  if (!match) return null;
  const [, yStr, mStr, dStr, hhStr, mmStr, ssStr, msStr = ''] = match;
  return buildStrictUtcEpochMs({
    year: Number(yStr),
    month: Number(mStr),
    day: Number(dStr),
    hour: Number(hhStr),
    minute: Number(mmStr),
    second: Number(ssStr),
    ms: Number(msStr.padEnd(3, '0')),
  });
}

/**
 * Validate literal 'YYYY-MM-DD' date with real Gregorian calendar bounds (zero JS Date rollover).
 */
export function isValidCalendarDateString(value) {
  if (typeof value !== 'string' || !CALENDAR_DATE_REGEX.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  return (
    buildStrictUtcEpochMs({
      year: Number(yearStr),
      month: Number(monthStr),
      day: Number(dayStr),
      hour: 0,
      minute: 0,
      second: 0,
      ms: 0,
    }) !== null
  );
}

/** True when a calendar date is already over everywhere the product is used. */
export function isPastCalendarDate(value, now = new Date()) {
  return value < now.toISOString().slice(0, 10);
}

/** True when a calendar date has not started anywhere yet (the furthest time zone is UTC+14). */
export function isFutureCalendarDate(value, now = new Date()) {
  return value > new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Normalize a pure calendar DATE value ('YYYY-MM-DD'), rejecting ISO timestamps and rollover dates.
 */
export function normalizeCalendarDateInput(value, fieldName = 'date') {
  if (!isValidCalendarDateString(value)) {
    throw new AppError({
      statusCode: 422,
      code: 'INVALID_CALENDAR_DATE',
      message: `Invalid calendar date for ${fieldName}; expected YYYY-MM-DD`,
      details: [{ field: fieldName, issue: 'INVALID_CALENDAR_DATE', message: 'Expected valid YYYY-MM-DD date' }],
    });
  }
  return value;
}

/**
 * Convert an instant (Date or strict ISO-8601 string with explicit Z or offset) into UTC ISO-8601 millisecond format.
 * Rejects calendar DATE strings and impossible calendar/time components without silent JS Date rollover.
 */
export function formatUtcIsoString(input = new Date()) {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid Date instant' });
    }
    return input.toISOString();
  }

  if (typeof input === 'string') {
    if (CALENDAR_DATE_REGEX.test(input)) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Pure calendar DATE cannot be implicitly coerced as UTC timestamp instant',
      });
    }

    const match = ISO_UTC_OR_OFFSET_REGEX.exec(input);
    if (!match) {
      // Distinguish missing explicit timezone vs malformed ISO format when T/time exists
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(input)) {
        throw new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'UTC instant string must include explicit timezone offset or Z',
        });
      }
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Malformed ISO-8601 instant' });
    }

    const [, yStr, mStr, dStr, hhStr, mmStr, ssStr, msStr = '', tzFull, offsetSign, offHStr, offMStr] = match;
    const ms = Number(msStr.padEnd(3, '0'));
    const wallUtcMs = buildStrictUtcEpochMs({
      year: Number(yStr),
      month: Number(mStr),
      day: Number(dStr),
      hour: Number(hhStr),
      minute: Number(mmStr),
      second: Number(ssStr),
      ms,
    });
    if (wallUtcMs === null) {
      throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid calendar or time components in instant' });
    }

    let offsetMs = 0;
    if (tzFull.toUpperCase() !== 'Z') {
      const offH = Number(offHStr);
      const offM = Number(offMStr);
      if (offH > 23 || offM > 59) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid timezone offset in instant' });
      }
      offsetMs = (offsetSign === '+' ? 1 : -1) * (offH * 60 + offM) * 60_000;
    }

    return new Date(wallUtcMs - offsetMs).toISOString();
  }

  throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Unsupported instant type' });
}

/**
 * Format an instant strictly as MySQL DATETIME(3) UTC string 'YYYY-MM-DD HH:mm:ss.sss'.
 */
export function toMysqlUtcDatetime3(input = new Date()) {
  const iso = formatUtcIsoString(input);
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
}

/**
 * Parse a MySQL UTC DATETIME(3) string or UTC Date back to canonical ISO-8601 UTC '...Z' without rollover.
 */
export function parseMysqlUtcDatetime3(value) {
  if (value instanceof Date) {
    return formatUtcIsoString(value);
  }
  if (typeof value === 'string') {
    const match = MYSQL_DATETIME_REGEX.exec(value);
    if (!match) {
      throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Unexpected MySQL DATETIME format' });
    }
    const [, yStr, mStr, dStr, hhStr, mmStr, ssStr, msStr = ''] = match;
    const epochMs = buildStrictUtcEpochMs({
      year: Number(yStr),
      month: Number(mStr),
      day: Number(dStr),
      hour: Number(hhStr),
      minute: Number(mmStr),
      second: Number(ssStr),
      ms: Number(msStr.padEnd(3, '0')),
    });
    if (epochMs === null) {
      throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Invalid MySQL DATETIME components' });
    }
    return new Date(epochMs).toISOString();
  }
  throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Unsupported MySQL DATETIME value' });
}

/**
 * Parse MySQL BIGINT / integer surrogate ID safely without silent string corruption.
 */
export function coercePositiveIntId(value, fieldName = 'id') {
  const str = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+$/.test(str)) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `Invalid positive integer identifier for ${fieldName}`,
      details: [{ field: fieldName, issue: 'INVALID_ID', message: 'Expected positive integer' }],
    });
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: `Unsafe integer range for ${fieldName}` });
  }
  return num;
}
