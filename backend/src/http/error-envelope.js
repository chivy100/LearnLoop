import { ZodError } from 'zod';

const SAFE_DETAIL_KEYS = new Set(['field', 'issue', 'message', 'rowNumber', 'column']);

/**
 * Typed domain/HTTP error mapped cleanly to Canonical Error Envelope without internal leaks.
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

export function sendSuccess(res, { statusCode = 200, data, pagination = undefined, meta = undefined, requestId = 'unknown', now = () => new Date() }) {
  const safeMeta = meta && !Array.isArray(meta) && typeof meta === 'object' ? meta : undefined;
  const paging = pagination ?? (Array.isArray(data) ? data.listPagination : undefined);
  const body = {
    data,
    ...(paging ? { pagination: paging } : {}),
    meta: {
      ...(safeMeta ?? {}),
      requestId: requestId || 'unknown',
      timestampUtc: now().toISOString(),
    },
  };
  return res.status(statusCode).json(body);
}

export function formatErrorBody({ code, message, requestId, details }) {
  const safeDetails = sanitizeDetails(details);
  return {
    error: {
      code,
      message,
      requestId: requestId || 'unknown',
      ...(safeDetails ? { details: safeDetails } : {}),
    },
  };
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
 * Build a route-level Content-Type guard for mutating endpoints (maps invalid Content-Type to 400 INVALID_CONTENT_TYPE, never 415).
 * Supports empty-body exemption when Content-Type is absent AND Content-Length is 0/absent without Transfer-Encoding,
 * and allows per-route multipart exemption without blind global enforcement.
 */
export function createContentTypeGuard({
  allowedTypes = ['application/json'],
  allowEmptyBody = true,
} = {}) {
  return function contentTypeGuard(req, res, next) {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH') {
      return next();
    }

    const rawContentType = req.headers?.['content-type'];
    const hasTransferEncoding = req.headers?.['transfer-encoding'] !== undefined;
    const rawContentLength = req.headers?.['content-length'];
    const isEmptyBody =
      !rawContentType &&
      !hasTransferEncoding &&
      (rawContentLength === undefined || rawContentLength === '0');

    if (allowEmptyBody && isEmptyBody) {
      return next();
    }

    const matchesAllowed = allowedTypes.some((type) => req.is(type));
    if (!matchesAllowed) {
      return next(
        new AppError({
          statusCode: 400,
          code: 'INVALID_CONTENT_TYPE',
          message: `Expected Content-Type: ${allowedTypes.join(' or ')}`,
          details: [
            {
              field: 'Content-Type',
              issue: 'INVALID_CONTENT_TYPE',
              message: `Expected ${allowedTypes.join(' or ')}`,
            },
          ],
        }),
      );
    }
    return next();
  };
}

/**
 * Route-level middleware requiring application/json (with optional empty-body exemption for bodyless POSTs).
 */
export const requireJsonContentType = createContentTypeGuard({
  allowedTypes: ['application/json'],
  allowEmptyBody: true,
});

/**
 * Convert body-parser JSON syntax & payload size errors into Canonical Error Envelope (zero HTML).
 */
export function jsonParseErrorMapper(err, req, res, next) {
  if (!err) return next();
  if (err.type === 'entity.too.large' || err.status === 413) {
    return next(
      new AppError({
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds configured payload limit',
      }),
    );
  }
  if (err instanceof SyntaxError && (err.type === 'entity.parse.failed' || err.status === 400)) {
    return next(
      new AppError({
        statusCode: 400,
        code: 'INVALID_JSON_SYNTAX',
        message: 'Malformed JSON syntax in request body',
      }),
    );
  }
  return next(err);
}

export function notFoundHandler(req, res) {
  return res.status(404).json(
    formatErrorBody({
      code: 'ROUTE_NOT_FOUND',
      message: 'Endpoint does not exist',
      requestId: req.requestId,
    }),
  );
}

/**
 * Map MySQL driver error numbers conservatively (never map 1213/1205 to business 409).
 */
const DB_UNAVAILABLE_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR', 'ER_SERVER_SHUTDOWN', 'ER_CON_COUNT_ERROR']);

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

export function createGlobalErrorHandler({ logger } = {}) {
  return function globalErrorHandler(err, req, res, next) {
    if (res.headersSent) {
      return next(err);
    }

    let mapped = err instanceof AppError ? err : null;
    if (!mapped && err instanceof ZodError) {
      mapped = mapZodError(err);
    }
    if (!mapped) {
      mapped = mapDatabaseError(err);
    }

    if (!mapped) {
      try {
        logger?.error?.('Unhandled internal error', {
          requestId: req.requestId || null,
          incidentCode: 'HTTP_UNHANDLED_ERROR',
        }, { error: err });
      } catch {
        // Logging must not prevent the canonical error response.
      }
      mapped = new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred',
      });
    } else if (mapped.statusCode >= 500) {
      try {
        logger?.warn?.('Operational service error', {
          requestId: req.requestId || null,
          incidentCode: 'HTTP_OPERATIONAL_ERROR',
        }, { error: err });
      } catch {
        // Logging must not change the primary API response.
      }
    }

    if (mapped.headers) {
      for (const [headerName, headerVal] of Object.entries(mapped.headers)) {
        res.setHeader(headerName, headerVal);
      }
    }

    return res.status(mapped.statusCode).json(
      formatErrorBody({
        code: mapped.code,
        message: mapped.message,
        requestId: req.requestId,
        details: mapped.details,
      }),
    );
  };
}
