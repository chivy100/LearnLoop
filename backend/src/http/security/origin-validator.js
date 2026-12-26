import { AppError } from '../../shared/errors/app-error.js';

function parseStrictOrigin(rawValue) {
  const raw = String(rawValue).trim();
  if (raw === '' || raw.includes('@') || raw.includes('?') || raw.includes('#') || raw.endsWith('/')) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    return null;
  }
  // Reject non-canonical origin strings (e.g. default port mismatches or implicit normalization quirks)
  if (raw.toLowerCase() !== parsed.origin.toLowerCase()) {
    return null;
  }

  return parsed.origin;
}

/**
 * Parse comma-separated or array origins into an immutable exact Set of canonical origins.
 * Rejects wildcard "*", userinfo, substring patterns, paths, queries, or non-http(s) schemes.
 */
export function buildAllowedOriginSet(originsInput) {
  const list = Array.isArray(originsInput)
    ? originsInput
    : typeof originsInput === 'string'
      ? originsInput.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

  if (list.length === 0) {
    throw new Error('Allowed origin set must not be empty');
  }

  const allowed = new Set();
  for (const item of list) {
    if (item === '*' || item.includes('*')) {
      throw new Error('Wildcard origins are strictly forbidden');
    }
    const strictOrigin = parseStrictOrigin(item);
    if (!strictOrigin) {
      throw new Error(`Invalid canonical origin (must be http/https origin without userinfo, path, query, hash, or trailing slash): ${item}`);
    }
    allowed.add(strictOrigin);
  }
  return allowed;
}

/**
 * Validate HTTP Origin (or optional exact Referer fallback origin if Origin absent) using exact Set match.
 * Distinguishes CSRF_ORIGIN_NULL, CSRF_ORIGIN_MISSING, and CSRF_ORIGIN_MISMATCH.
 */
export function validateOrigin({ originHeader, refererHeader, allowedOrigins, allowRefererFallback = false }) {
  const allowedSet = allowedOrigins instanceof Set ? allowedOrigins : buildAllowedOriginSet(allowedOrigins);

  if (originHeader !== undefined && originHeader !== null) {
    const rawOrigin = String(originHeader).trim();
    if (rawOrigin === 'null') {
      throw new AppError({
        statusCode: 403,
        code: 'CSRF_ORIGIN_NULL',
        message: 'Opaque Origin "null" is rejected for protected requests',
      });
    }
    if (rawOrigin === '') {
      throw new AppError({
        statusCode: 403,
        code: 'CSRF_ORIGIN_MISSING',
        message: 'Empty Origin header is rejected',
      });
    }

    const parsedOrigin = parseStrictOrigin(rawOrigin);
    if (!parsedOrigin || !allowedSet.has(parsedOrigin)) {
      throw new AppError({
        statusCode: 403,
        code: 'CSRF_ORIGIN_MISMATCH',
        message: parsedOrigin ? 'Origin is not in exact allowlist' : 'Malformed or disallowed Origin header',
      });
    }

    return parsedOrigin;
  }

  if (allowRefererFallback && typeof refererHeader === 'string' && refererHeader.trim() !== '') {
    const trimmedReferer = refererHeader.trim();
    let refererOrigin;
    try {
      // Reject userinfo (including empty authority userinfo like https://@host) without forbidding @ in query/path
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*@/.test(trimmedReferer)) {
        throw new Error('Referer must not include userinfo');
      }
      const parsed = new URL(trimmedReferer);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.username !== '' ||
        parsed.password !== ''
      ) {
        throw new Error('Unsupported or unsafe Referer');
      }
      refererOrigin = parsed.origin;
    } catch {
      throw new AppError({
        statusCode: 403,
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Malformed Referer header',
      });
    }

    if (!allowedSet.has(refererOrigin)) {
      throw new AppError({
        statusCode: 403,
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Referer origin is not in exact allowlist',
      });
    }
    return refererOrigin;
  }

  throw new AppError({
    statusCode: 403,
    code: 'CSRF_ORIGIN_MISSING',
    message: 'Origin header is required for this request',
  });
}
