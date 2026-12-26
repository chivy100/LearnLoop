import { randomBytes, randomUUID } from 'node:crypto';
import { SignJWT, decodeProtectedHeader, errors as joseErrors, jwtVerify } from 'jose';
import { AppError } from '../../shared/errors/app-error.js';
import { parseStrictUtcIsoZTimestampMs } from '../../shared/date-helpers.js';

export const DEFAULT_JWT_ISSUER = 'learnloop-api';
export const DEFAULT_JWT_AUDIENCE = 'learnloop-api-v1';
export const MAX_ACCESS_JWT_TTL_SECONDS = 900;
export const DEFAULT_CLOCK_TOLERANCE_SECONDS = 15;
export const MAX_PREVIOUS_KEY_WINDOW_SECONDS = MAX_ACCESS_JWT_TTL_SECONDS + DEFAULT_CLOCK_TOLERANCE_SECONDS;

const BASE64URL_32_BYTE_REGEX = /^[A-Za-z0-9_-]{43}$/;
const DECIMAL_UINT_REGEX = /^(?:0|[1-9]\d*)$/;
const INVALID_ACCESS_TOKEN_MESSAGE = 'Invalid access token';

function createInvalidTokenError() {
  return new AppError({
    statusCode: 401,
    code: 'UNAUTHORIZED',
    message: INVALID_ACCESS_TOKEN_MESSAGE,
  });
}

function isPreviousKeyRetired(keyEntry, currentNow) {
  return Boolean(
    keyEntry?.isPrevious
    && keyEntry.validUntilMs !== null
    && currentNow.getTime() > keyEntry.validUntilMs,
  );
}

function resolvePreviousKeyValidUntilMs({ previousKeyValidUntilEpochMs, previousKeyValidUntilUtc }) {
  if (previousKeyValidUntilEpochMs !== undefined) {
    if (!Number.isFinite(previousKeyValidUntilEpochMs)) {
      throw new Error('previousKeyValidUntilEpochMs must be a finite epoch millisecond timestamp');
    }
    return previousKeyValidUntilEpochMs;
  }
  if (typeof previousKeyValidUntilUtc === 'string' && previousKeyValidUntilUtc.trim() !== '') {
    const parsed = parseStrictUtcIsoZTimestampMs(previousKeyValidUntilUtc.trim());
    if (parsed === null) {
      throw new Error('previousKeyValidUntilUtc must be a valid calendar UTC ISO-8601 timestamp ending in Z');
    }
    return parsed;
  }
  throw new Error('Previous JWT signing key requires explicit absolute UTC deadline (JWT_PREVIOUS_KEY_VALID_UNTIL)');
}

/**
 * Generate a 32-byte cryptographically random HS256 signing key encoded as Base64URL.
 */
export function generateBase64UrlSigningKey32() {
  return randomBytes(32).toString('base64url');
}

/**
 * Decode a Base64URL 32-byte signing key fail-closed.
 * Never accepts non-Base64URL keys or keys whose decoded byte length differs from 32 bytes.
 */
export function decodeBase64UrlSigningKey32(rawKey, keyLabel = 'signing key') {
  if (typeof rawKey !== 'string' || !BASE64URL_32_BYTE_REGEX.test(rawKey)) {
    throw new Error(`Invalid ${keyLabel}: expected 43-char Base64URL encoding of 32 bytes`);
  }
  const bytes = Buffer.from(rawKey, 'base64url');
  if (bytes.length !== 32 || bytes.toString('base64url') !== rawKey) {
    throw new Error(`Invalid ${keyLabel}: canonical 32-byte Base64URL check failed`);
  }
  return new Uint8Array(bytes);
}

/**
 * Convert MySQL BIGINT UNSIGNED `token_version` into a lossless canonical decimal string.
 * NEVER uses Number(...) so uint64 values above Number.MAX_SAFE_INTEGER remain exact.
 */
export function normalizeTokenVersionDecimal(rawVersion) {
  if (typeof rawVersion === 'bigint') {
    if (rawVersion < 0n) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Invalid negative token_version',
      });
    }
    return rawVersion.toString(10);
  }

  if (typeof rawVersion === 'string') {
    const trimmed = rawVersion.trim();
    if (!DECIMAL_UINT_REGEX.test(trimmed)) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Invalid decimal string token_version',
      });
    }
    return trimmed;
  }

  if (typeof rawVersion === 'number') {
    if (!Number.isSafeInteger(rawVersion) || rawVersion < 0) {
      throw new AppError({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Unsafe numeric token_version refused to preserve 64-bit precision',
      });
    }
    return String(rawVersion);
  }

  throw new AppError({
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: 'Unsupported token_version representation',
  });
}

/**
 * Create a HS256 JWT Access Token issuer/verifier powered by jose@6.3.1.
 * - Requires kid on protected headers; refuses unknown/missing kid and non-HS256 algorithms.
 * - Supports bounded previous key verification strictly <= TTL (900s) + clockTolerance (15s).
 * - Never embeds static roles/permissions or numeric BIGINT internal user IDs.
 */
export function createJwtService({
  issuer = DEFAULT_JWT_ISSUER,
  audience = DEFAULT_JWT_AUDIENCE,
  ttlSeconds = MAX_ACCESS_JWT_TTL_SECONDS,
  clockToleranceSeconds = DEFAULT_CLOCK_TOLERANCE_SECONDS,
  currentKeyId,
  currentSigningKeyBase64Url,
  previousKeyId = undefined,
  previousSigningKeyBase64Url = undefined,
  previousKeyValidUntilEpochMs = undefined,
  previousKeyValidUntilUtc = undefined,
  now = () => new Date(),
} = {}) {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_ACCESS_JWT_TTL_SECONDS) {
    throw new Error(`ACCESS_JWT_TTL_SECONDS must be integer between 1 and ${MAX_ACCESS_JWT_TTL_SECONDS}`);
  }
  if (!Number.isInteger(clockToleranceSeconds) || clockToleranceSeconds < 0 || clockToleranceSeconds > DEFAULT_CLOCK_TOLERANCE_SECONDS) {
    throw new Error(`JWT_CLOCK_TOLERANCE_SECONDS must be integer between 0 and ${DEFAULT_CLOCK_TOLERANCE_SECONDS}`);
  }
  if (typeof currentKeyId !== 'string' || currentKeyId.trim() === '') {
    throw new Error('JWT_KEY_ID is required');
  }

  const normalizedCurrentKid = currentKeyId.trim();
  const keyMap = new Map();
  keyMap.set(normalizedCurrentKid, {
    keyBytes: decodeBase64UrlSigningKey32(currentSigningKeyBase64Url, 'JWT_SIGNING_SECRET'),
    isPrevious: false,
    validUntilMs: null,
  });

  if (previousKeyId || previousSigningKeyBase64Url || previousKeyValidUntilEpochMs !== undefined || previousKeyValidUntilUtc !== undefined) {
    if (!previousKeyId || !previousSigningKeyBase64Url) {
      throw new Error('Both previousKeyId and previousSigningKeyBase64Url must be provided together');
    }
    const normalizedPrevKid = previousKeyId.trim();
    if (normalizedPrevKid === normalizedCurrentKid) {
      throw new Error('previousKeyId must differ from currentKeyId');
    }

    const explicitValidUntilMs = resolvePreviousKeyValidUntilMs({
      previousKeyValidUntilEpochMs,
      previousKeyValidUntilUtc,
    });
    const maxPrevDeadlineMs = now().getTime() + (ttlSeconds + clockToleranceSeconds) * 1000;
    if (explicitValidUntilMs > maxPrevDeadlineMs) {
      throw new Error('JWT_PREVIOUS_KEY_VALID_UNTIL exceeds ACCESS_JWT_TTL_SECONDS + JWT_CLOCK_TOLERANCE_SECONDS window');
    }

    keyMap.set(normalizedPrevKid, {
      keyBytes: decodeBase64UrlSigningKey32(previousSigningKeyBase64Url, 'JWT_PREVIOUS_SIGNING_SECRET'),
      isPrevious: true,
      validUntilMs: explicitValidUntilMs,
    });
  }

  const maxTokenAgeSeconds = ttlSeconds;

  async function issueAccessToken({ userPublicId, tokenFamilyId, tokenVersion, jti = randomUUID() }) {
    if (typeof userPublicId !== 'string' || userPublicId.trim() === '') {
      throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'JWT sub requires users.public_id' });
    }
    if (typeof tokenFamilyId !== 'string' || tokenFamilyId.trim() === '') {
      throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'JWT fid requires token_family_id' });
    }
    const decimalTokenVersion = normalizeTokenVersionDecimal(tokenVersion);
    const issuedAtSeconds = Math.floor(now().getTime() / 1000);
    const expiresAtSeconds = issuedAtSeconds + ttlSeconds;
    const activeEntry = keyMap.get(normalizedCurrentKid);

    // Intentionally omit `nbf`; bind exact HS256, kid, iss, aud, sub, jti, fid, tv, iat, exp
    const token = await new SignJWT({
      fid: tokenFamilyId,
      tv: decimalTokenVersion,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: normalizedCurrentKid })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(userPublicId)
      .setJti(jti)
      .setIssuedAt(issuedAtSeconds)
      .setExpirationTime(expiresAtSeconds)
      .sign(activeEntry.keyBytes);

    return Object.freeze({
      accessToken: token,
      expiresInSeconds: ttlSeconds,
      jti,
      kid: normalizedCurrentKid,
      tokenVersion: decimalTokenVersion,
    });
  }

  async function verifyAccessToken(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.trim() === '' || rawToken.length > 4096) {
      throw createInvalidTokenError();
    }

    let protectedHeader;
    try {
      protectedHeader = decodeProtectedHeader(rawToken);
    } catch {
      throw createInvalidTokenError();
    }

    if (
      !protectedHeader ||
      protectedHeader.alg !== 'HS256' ||
      typeof protectedHeader.kid !== 'string' ||
      protectedHeader.kid.trim() === ''
    ) {
      throw createInvalidTokenError();
    }

    const keyEntry = keyMap.get(protectedHeader.kid);
    const currentNow = now();
    if (!keyEntry) {
      throw createInvalidTokenError();
    }

    // Verify cryptographic HMAC signature via jose BEFORE evaluating key rotation deadline so forged tokens
    // claiming an expired previous kid receive the same 401 UNAUTHORIZED response as unknown kids.
    let verified;
    try {
      verified = await jwtVerify(rawToken, keyEntry.keyBytes, {
        algorithms: ['HS256'],
        issuer,
        audience,
        clockTolerance: clockToleranceSeconds,
        maxTokenAge: `${maxTokenAgeSeconds}s`,
        currentDate: currentNow,
        requiredClaims: ['iss', 'aud', 'sub', 'jti', 'fid', 'tv', 'iat', 'exp'],
      });
    } catch (err) {
      if (isPreviousKeyRetired(keyEntry, currentNow)) {
        throw createInvalidTokenError();
      }
      if (err instanceof joseErrors.JWTExpired) {
        throw new AppError({
          statusCode: 401,
          code: 'TOKEN_EXPIRED',
          message: 'Access token has expired',
        });
      }
      throw createInvalidTokenError();
    }

    if (isPreviousKeyRetired(keyEntry, currentNow)) {
      throw createInvalidTokenError();
    }

    const { payload } = verified;
    if (
      typeof payload.sub !== 'string' ||
      payload.sub.trim() === '' ||
      typeof payload.jti !== 'string' ||
      payload.jti.trim() === '' ||
      typeof payload.fid !== 'string' ||
      payload.fid.trim() === '' ||
      typeof payload.tv !== 'string' ||
      !DECIMAL_UINT_REGEX.test(payload.tv) ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= payload.iat ||
      payload.exp - payload.iat > ttlSeconds
    ) {
      throw createInvalidTokenError();
    }

    return Object.freeze({
      kid: protectedHeader.kid,
      sub: payload.sub,
      jti: payload.jti,
      fid: payload.fid,
      tv: payload.tv,
      iat: payload.iat,
      exp: payload.exp,
    });
  }

  return Object.freeze({
    issueAccessToken,
    verifyAccessToken,
  });
}

export function createJwtServiceFromEnv(config, overrides = {}) {
  return createJwtService({
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    ttlSeconds: config.ACCESS_JWT_TTL_SECONDS,
    clockToleranceSeconds: config.JWT_CLOCK_TOLERANCE_SECONDS,
    currentKeyId: config.JWT_KEY_ID,
    currentSigningKeyBase64Url: config.JWT_SIGNING_SECRET,
    previousKeyId: config.JWT_PREVIOUS_KEY_ID,
    previousSigningKeyBase64Url: config.JWT_PREVIOUS_SIGNING_SECRET,
    previousKeyValidUntilEpochMs: config.JWT_PREVIOUS_KEY_VALID_UNTIL_MS,
    previousKeyValidUntilUtc: config.JWT_PREVIOUS_KEY_VALID_UNTIL,
    ...overrides,
  });
}
