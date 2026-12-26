import path from 'node:path';
import { AppError } from '../../shared/errors/app-error.js';
import { buildAllowedOriginSet, validateOrigin } from '../security/origin-validator.js';

export const DEFAULT_COOKIE_LIFECYCLE_PATHS = Object.freeze([
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/logout-all',
]);

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Canonicalize an HTTP path according to Express 5 default matching semantics
 * (case-insensitive, non-strict trailing slash, normalized dot segments, decoded percent-encoding).
 * Throws 400 INVALID_REQUEST_URI fail-closed if percent-encoding is malformed.
 */
export function normalizeExpressMatchPath(rawUrlOrPath) {
  const withoutQuery = String(rawUrlOrPath || '').split('?')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    throw new AppError({
      statusCode: 400,
      code: 'INVALID_REQUEST_URI',
      message: 'Malformed percent-encoding in request URI',
    });
  }

  const withLeadingSlash = decoded.startsWith('/') ? decoded : `/${decoded}`;
  const posixNormalized = path.posix.normalize(withLeadingSlash).replace(/\/{2,}/g, '/');
  const trimmedTrailing = posixNormalized.length > 1 ? posixNormalized.replace(/\/+$/, '') : posixNormalized;
  return trimmedTrailing.toLowerCase();
}

function enforceCookieLifecycleCsrf({ req, next, allowedSet, allowRefererFallback }) {
  const method = (req.method || 'GET').toUpperCase();
  if (SAFE_HTTP_METHODS.has(method)) {
    return next();
  }

  if (method !== 'POST') {
    return next(
      new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Cookie lifecycle endpoints only accept POST requests',
      }),
    );
  }

  try {
    validateOrigin({
      originHeader: req.headers?.origin,
      refererHeader: req.headers?.referer,
      allowedOrigins: allowedSet,
      allowRefererFallback,
    });
  } catch (err) {
    return next(err);
  }

  const csrfHeader = req.headers?.['x-csrf-protection'];
  if (csrfHeader !== '1') {
    return next(
      new AppError({
        statusCode: 403,
        code: 'CSRF_HEADER_MISSING',
        message: 'Missing or invalid X-CSRF-Protection static header on cookie-authenticated route',
      }),
    );
  }

  return next();
}

/**
 * Direct route/router-level Cookie CSRF guard (preferred when mounting auth lifecycle routers directly).
 * Enforces exact Origin allowlist + static preflight-forcing X-CSRF-Protection: 1 on POST only;
 * leaves safe methods (GET/HEAD/OPTIONS) unaffected and never touches Bearer-only domain APIs.
 * Note: X-CSRF-Protection: 1 triggers CORS preflight / blocks simple forms; it is NOT a secret/anti-XSS token.
 */
export function createCookieCsrfRouteGuard({
  allowedOrigins,
  allowRefererFallback = false,
} = {}) {
  const allowedSet = allowedOrigins instanceof Set ? allowedOrigins : buildAllowedOriginSet(allowedOrigins);

  return function cookieCsrfRouteMiddleware(req, res, next) {
    return enforceCookieLifecycleCsrf({ req, next, allowedSet, allowRefererFallback });
  };
}

/**
 * App-level Cookie-authenticated unsafe route guard:
 * - Normalizes path per Express 5 default semantics (case-insensitive, trailing slash, dot segments, encoded chars)
 * - Applied ONLY to cookie-authenticated auth lifecycle routes (/refresh, /logout, /logout-all)
 * - NEVER applied to safe methods (GET/HEAD/OPTIONS) or Bearer-only domain APIs (CLI/Postman without Origin)
 * - Requires POST method, exact Origin allowlist match, AND static preflight-forcing header X-CSRF-Protection: 1
 *   (Note: X-CSRF-Protection: 1 is a static custom header to trigger CORS preflight / block simple <form>;
 *   it is NOT a secret per-session CSRF token and does NOT protect against XSS.)
 * - Does NOT replace CORS middleware.
 * - Does NOT implement Refresh Race / Grace Window / Lost Response / Single-Session Logout.
 */
export function createCookieCsrfGuard({
  allowedOrigins,
  protectedPaths = DEFAULT_COOKIE_LIFECYCLE_PATHS,
  allowRefererFallback = false,
} = {}) {
  const allowedSet = allowedOrigins instanceof Set ? allowedOrigins : buildAllowedOriginSet(allowedOrigins);
  const normalizedPathSet = new Set(Array.from(protectedPaths, (p) => normalizeExpressMatchPath(p)));

  return function cookieCsrfMiddleware(req, res, next) {
    let normalizedOriginal;
    let normalizedMounted;
    try {
      normalizedOriginal = normalizeExpressMatchPath(req.originalUrl || req.url || '');
      normalizedMounted = normalizeExpressMatchPath(req.path || normalizedOriginal);
    } catch (err) {
      return next(err);
    }

    if (!normalizedPathSet.has(normalizedOriginal) && !normalizedPathSet.has(normalizedMounted)) {
      return next();
    }

    return enforceCookieLifecycleCsrf({ req, next, allowedSet, allowRefererFallback });
  };
}

const DEFAULT_LEARNLOOP_AUTH_COOKIE_PATTERN =
  /^(?:__(?:Host|Secure)-)?(?:learnloop[_-]?(?:refresh|session|auth|token)|refresh[_-]?token|auth[_-]?session|access[_-]?token|session[_-]?id|sid)$/i;

/**
 * Inspect Cookie header strictly for LearnLoop authentication/session cookies without relying on User-Agent.
 */
export function hasLearnLoopAuthCookie(rawCookieHeader, customCookieNames = null) {
  if (typeof rawCookieHeader !== 'string' || rawCookieHeader.trim() === '') {
    return false;
  }
  const customSet =
    customCookieNames && customCookieNames.length > 0
      ? new Set(Array.from(customCookieNames, (n) => String(n).trim().toLowerCase()))
      : null;

  const pairs = rawCookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    const cookieName = (eqIdx === -1 ? pair : pair.slice(0, eqIdx)).trim();
    if (!cookieName) continue;
    if (DEFAULT_LEARNLOOP_AUTH_COOKIE_PATTERN.test(cookieName)) {
      return true;
    }
    if (customSet && customSet.has(cookieName.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * Login / Credential submission guard for POST /api/v1/auth/login:
 * - Never applies state-changing CSRF checks to safe HTTP methods (GET/HEAD/OPTIONS)
 * - Requires strict Content-Type: application/json (-> 400 INVALID_CONTENT_TYPE)
 * - Requires static custom header X-CSRF-Protection: 1 (-> 403 CSRF_HEADER_MISSING)
 * - Does NOT distinguish browser vs API clients by User-Agent
 * - Request context handling:
 *   1) If Origin present -> strict serialized origin check against allowlist (never falls back to Referer)
 *   2) Else if Referer present -> URL origin check against allowlist (rejects userinfo, allows path/query)
 *   3) Else (no Origin and no Referer) -> ALLOWED ONLY when NO LearnLoop ambient auth cookie is present
 * - Note: Does NOT add CORS response headers or custom CORS middleware.
 * - Note: Cookie-authenticated lifecycle endpoints (/refresh, /logout, /logout-all) NEVER get the missing-Origin exemption.
 */
export function createLoginJsonCsrfGuard({ allowedOrigins, authCookieNames = null } = {}) {
  const allowedSet = allowedOrigins instanceof Set ? allowedOrigins : buildAllowedOriginSet(allowedOrigins);

  return function loginJsonCsrfMiddleware(req, res, next) {
    const method = (req.method || 'GET').toUpperCase();
    if (SAFE_HTTP_METHODS.has(method)) {
      return next();
    }
    if (method !== 'POST') {
      return next(
        new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Login endpoint only accepts POST requests',
        }),
      );
    }

    if (!req.is('application/json')) {
      return next(
        new AppError({
          statusCode: 400,
          code: 'INVALID_CONTENT_TYPE',
          message: 'Credential endpoints require Content-Type: application/json',
        }),
      );
    }

    const csrfHeader = req.headers?.['x-csrf-protection'];
    if (csrfHeader !== '1') {
      return next(
        new AppError({
          statusCode: 403,
          code: 'CSRF_HEADER_MISSING',
          message: 'Missing or invalid X-CSRF-Protection static header on login route',
        }),
      );
    }

    const rawOriginHeader = req.headers?.origin;
    if (rawOriginHeader !== undefined && rawOriginHeader !== null) {
      try {
        validateOrigin({
          originHeader: rawOriginHeader,
          refererHeader: undefined,
          allowedOrigins: allowedSet,
          allowRefererFallback: false,
        });
        return next();
      } catch (err) {
        return next(err);
      }
    }

    const rawRefererHeader = req.headers?.referer;
    if (typeof rawRefererHeader === 'string' && rawRefererHeader.trim() !== '') {
      try {
        validateOrigin({
          originHeader: undefined,
          refererHeader: rawRefererHeader,
          allowedOrigins: allowedSet,
          allowRefererFallback: true,
        });
        return next();
      } catch (err) {
        return next(err);
      }
    }

    if (hasLearnLoopAuthCookie(req.headers?.cookie, authCookieNames)) {
      return next(
        new AppError({
          statusCode: 403,
          code: 'CSRF_ORIGIN_MISSING',
          message: 'Origin or Referer header is required when LearnLoop authentication cookie is present',
        }),
      );
    }

    return next();
  };
}
