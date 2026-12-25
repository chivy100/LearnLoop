import { createHash, randomBytes } from 'node:crypto';

export const REFRESH_COOKIE_NAME = 'learnloop_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * Generate a 32-byte cryptographically random opaque refresh token in Base64URL.
 */
export function generateOpaqueRefreshToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * Compute exact 32-byte SHA-256 binary digest matching MySQL BINARY(32) storage (`uq_as_refresh_hash`).
 */
export function hashOpaqueTokenSha256(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    return null;
  }
  return createHash('sha256').update(rawToken, 'utf8').digest();
}

/**
 * Build non-reversible hash prefix string for safe single-process rate limiting keys (never full hash/token).
 */
export function buildRefreshRateLimitPrefix(rawRefreshToken) {
  const hash = hashOpaqueTokenSha256(rawRefreshToken);
  if (!hash) return 'no-refresh-cookie';
  return hash.subarray(0, 8).toString('hex');
}

/**
 * Build host-only httpOnly refresh cookie options.
 * - HttpOnly, Host-only (zero Domain attribute), Path=/api/v1/auth, SameSite=Lax
 * - Secure=false for local HTTP dev/test, Secure=true mandatory for staging/production
 */
export function buildRefreshCookieOptions({ secure, maxAgeMs = undefined } = {}) {
  if (typeof secure !== 'boolean') {
    throw new Error('buildRefreshCookieOptions requires explicit boolean secure flag');
  }

  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
}

/**
 * Parse `Cookie` header safely without trusting Express cookie-parser packages or throwing on malformed `%` values.
 */
export function parseCookieHeader(rawCookieHeader) {
  const map = new Map();
  if (typeof rawCookieHeader !== 'string' || rawCookieHeader.trim() === '') {
    return map;
  }

  for (const segment of rawCookieHeader.split(';')) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = segment.slice(0, eqIndex).trim();
    const rawValue = segment.slice(eqIndex + 1).trim();
    if (!name) continue;
    try {
      map.set(name, decodeURIComponent(rawValue));
    } catch {
      map.set(name, rawValue);
    }
  }
  return map;
}

export function extractRefreshTokenFromCookieHeader(rawCookieHeader) {
  const cookies = parseCookieHeader(rawCookieHeader);
  const val = cookies.get(REFRESH_COOKIE_NAME);
  return typeof val === 'string' && val.trim() !== '' ? val.trim() : null;
}

export function setRefreshCookie(res, { rawRefreshToken, secure, maxAgeMs }) {
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, buildRefreshCookieOptions({ secure, maxAgeMs }));
}

export function clearRefreshCookie(res, { secure }) {
  res.clearCookie(REFRESH_COOKIE_NAME, buildRefreshCookieOptions({ secure }));
}
