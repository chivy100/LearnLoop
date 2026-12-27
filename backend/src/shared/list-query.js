import { AppError } from './errors/app-error.js';

/**
 * Opt-in server-side search, sort and offset paging for a list query.
 * `sql` is the already authorized and scoped SELECT (no ORDER BY / LIMIT). It is wrapped as a derived
 * table, so search and sort only ever see the columns that SELECT exposes. Column names come from the
 * caller's spec, never from the request; request values are always bound parameters.
 *
 * spec: { search: ['title'], sorts: { title: 'title' }, filters: { status: 'status' },
 *         defaultSort: 'createdAt', defaultOrder: 'desc', tiebreak: 'id', ownsPaging: boolean }
 * `ownsPaging: false` means the endpoint already has its own `limit`, so that key alone changes nothing.
 */
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;
const MAX_OFFSET = 1_000_000;
const MAX_TERM = 100;

function invalid(field, message) {
  return new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid list query', details: [{ field, message }] });
}

function text(query, key) {
  const value = query?.[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' && typeof value !== 'number') throw invalid(key, `${key} must be a single value`);
  return String(value).trim() || null;
}

function integer(query, key, fallback, min, max) {
  const value = text(query, key);
  if (value === null) return fallback;
  const number = /^\d{1,7}$/u.test(value) ? Number(value) : Number.NaN;
  if (!(number >= min && number <= max)) throw invalid(key, `${key} must be an integer from ${min} to ${max}`);
  return number;
}

/**
 * Codes and references live in ASCII columns, and MySQL refuses to compare those with accented text.
 * Reading the column as utf8mb4 makes such a search find nothing instead of failing.
 */
export const asText = (column) => `CONVERT(${column} USING utf8mb4)`;

export function parseListQuery(query, spec) {
  const triggers = ['q', 'sortBy', 'sortOrder', ...Object.keys(spec.filters ?? {})];
  if (spec.ownsPaging !== false) triggers.push('limit', 'offset');
  if (!triggers.some((key) => text(query, key) !== null)) return null;
  if (text(query, 'cursor') !== null) throw invalid('cursor', 'cursor cannot be combined with search, sort or filters; use offset');

  const term = text(query, 'q');
  if (term !== null && (term.length > MAX_TERM || !spec.search?.length)) throw invalid('q', `q must be at most ${MAX_TERM} characters`);
  const sortBy = text(query, 'sortBy') ?? spec.defaultSort;
  if (!Object.hasOwn(spec.sorts, sortBy)) throw invalid('sortBy', `sortBy must be one of: ${Object.keys(spec.sorts).join(', ')}`);
  const sortOrder = text(query, 'sortOrder') ?? spec.defaultOrder ?? 'asc';
  if (sortOrder !== 'asc' && sortOrder !== 'desc') throw invalid('sortOrder', 'sortOrder must be asc or desc');

  const where = [];
  const params = [];
  if (term !== null) {
    const pattern = `%${term.replace(/[\\%_]/gu, '\\$&')}%`;
    where.push(`(${spec.search.map((column) => `${asText(column)} LIKE ?`).join(' OR ')})`);
    params.push(...spec.search.map(() => pattern));
  }
  for (const [key, column] of Object.entries(spec.filters ?? {})) {
    const value = text(query, key);
    if (value === null) continue;
    if (value.length > MAX_TERM) throw invalid(key, `${key} is too long`);
    where.push(`${asText(column)} = ?`);
    params.push(value);
  }
  const direction = sortOrder.toUpperCase();
  return Object.freeze({
    where: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
    orderBy: `ORDER BY ${spec.sorts[sortBy]} ${direction}, ${spec.tiebreak} ${direction}`,
    limit: integer(query, 'limit', DEFAULT_LIMIT, 1, MAX_LIMIT),
    offset: integer(query, 'offset', 0, 0, MAX_OFFSET),
  });
}

/** Runs a parsed list query. Both numbers are validated integers, so they are safe to inline. */
export async function runListQuery(tx, sql, params, list) {
  const from = `FROM (${sql}) AS list_rows ${list.where}`;
  const bound = [...params, ...list.params];
  const [counts] = await tx.execute(`SELECT COUNT(*) AS total ${from}`, bound);
  const [rows] = await tx.execute(`SELECT * ${from} ${list.orderBy} LIMIT ${list.limit} OFFSET ${list.offset}`, bound);
  const total = Number(counts[0]?.total ?? 0);
  return { rows, pagination: { limit: list.limit, offset: list.offset, total, hasMore: list.offset + rows.length < total } };
}

/** Carries paging on an array result without changing what the array serializes to. */
export function withPagination(items, pagination) {
  return pagination ? Object.defineProperty(items, 'listPagination', { value: pagination }) : items;
}
