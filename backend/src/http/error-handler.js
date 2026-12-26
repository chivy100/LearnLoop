import { ZodError } from 'zod';
import {
  AppError,
  sanitizeDetails,
  mapZodError,
  mapDatabaseError,
} from '../shared/errors/app-error.js';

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
