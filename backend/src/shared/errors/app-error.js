const SAFE_DETAIL_KEYS = new Set(['field', 'issue', 'message', 'rowNumber', 'column']);

/**
 * Typed domain/application error mapped cleanly to Canonical Error Envelope without internal leaks.
 * Lives in shared/errors so domain modules never depend on the HTTP layer.
 */
export class AppError extends Error {
  constructor({ statusCode = 500, code = 'INTERNAL_ERROR', message = 'Request failed', details = undefined, headers = undefined, cause = undefined }) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = sanitizeDetails(details);
    this.headers = headers && typeof headers === 'object' ? { ...headers } : undefined;
  }
}

export function sanitizeDetails(details) {
  if (!Array.isArray(details) || details.length === 0) return undefined;
  const cleaned = [];
  for (const item of details.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const safeItem = {};
    for (const key of SAFE_DETAIL_KEYS) {
      if (item[key] !== undefined && (typeof item[key] === 'string' || typeof item[key] === 'number')) {
        safeItem[key] = item[key];
      }
    }
    if (Object.keys(safeItem).length > 0) {
      cleaned.push(safeItem);
    }
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function mapZodError(zodError) {
  const details = zodError.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : '<body/root>',
    issue:
      typeof issue.params?.issueCode === 'string' && issue.params.issueCode
        ? issue.params.issueCode
        : issue.code
          ? String(issue.code).toUpperCase()
          : 'VALIDATION_ERROR',
    message:
      typeof issue.params?.issueMessage === 'string' && issue.params.issueMessage
        ? issue.params.issueMessage
        : issue.message,
  }));

  const onlyPasswordPolicyRejections =
    zodError.issues.length > 0 &&
    zodError.issues.every((issue) => issue.params?.appErrorCode === 'WEAK_OR_BLOCKED_PASSWORD');

  if (onlyPasswordPolicyRejections) {
    return new AppError({
      statusCode: 422,
      code: 'WEAK_OR_BLOCKED_PASSWORD',
      message: 'Password does not meet security policy requirements',
      details,
    });
  }

  return new AppError({
    statusCode: 422,
    code: 'VALIDATION_ERROR',
    message: 'Validation failed for request payload',
    details,
  });
}

/**
 * Map MySQL driver error numbers conservatively (never map 1213/1205 to business 409).
 */
const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'ER_SERVER_SHUTDOWN',
  'ER_CON_COUNT_ERROR',
]);

export function mapDatabaseError(err) {
  const errno = err?.errno;
  if (DB_UNAVAILABLE_CODES.has(err?.code)) {
    return new AppError({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'The service is temporarily unavailable; please retry later',
    });
  }
  if (errno === 1205) {
    return new AppError({
      statusCode: 503,
      code: 'DB_LOCK_TIMEOUT',
      message: 'Database lock wait timeout; please retry later',
    });
  }
  if (errno === 1213) {
    return new AppError({
      statusCode: 503,
      code: 'TRANSIENT_DB_DEADLOCK',
      message: 'Transient database deadlock encountered; please retry safely',
      headers: { 'Retry-After': '1' },
    });
  }
  return null;
}
