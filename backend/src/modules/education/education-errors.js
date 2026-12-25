const SAFE_DETAIL_KEYS = new Set(['field', 'issue', 'message', 'rowNumber', 'column']);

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

/**
 * Pure Node.js domain/HTTP error matching backend/src/http/error-envelope.js AppError shape.
 * Zero external dependencies so Education modules remain testable without node_modules.
 */
export class EducationError extends Error {
  constructor({
    statusCode = 500,
    code = 'INTERNAL_ERROR',
    message = 'Request failed',
    details = undefined,
    headers = undefined,
    cause = undefined,
  } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'EducationError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = sanitizeDetails(details);
    this.headers = headers && typeof headers === 'object' ? { ...headers } : undefined;
  }
}

export function fail(statusCode, code, message, details = undefined, ErrorClass = EducationError) {
  throw new ErrorClass({ statusCode, code, message, details });
}

export function createErrorFactory(ErrorClass = EducationError) {
  return function throwError(statusCode, code, message, details = undefined, headers = undefined) {
    throw new ErrorClass({ statusCode, code, message, details, headers });
  };
}
