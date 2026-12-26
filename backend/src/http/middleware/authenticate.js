import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTokenVersionDecimal } from '../../modules/identity/jwt.service.js';

/**
 * Extract strict `Authorization: Bearer <token>` header without accepting query params or cookie access tokens.
 */
export function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }
  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || parts[1] === '') {
    return null;
  }
  return parts[1];
}

/**
 * Evaluate all 9 mandatory Access JWT verification steps:
 * (1-4) Signature, HS256 alg, iss/aud/exp/iat/maxAge, kid via jose
 * (5-7) Live DB user status & lossless decimal token_version equality
 * (8-9) Live DB token family activity & idle/absolute session expiry
 */
export async function authenticateAccessRequest({
  authorizationHeader,
  jwtService,
  authRepository,
  now = () => new Date(),
}) {
  const bearerToken = extractBearerToken(authorizationHeader);
  if (!bearerToken) {
    throw new AppError({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Bearer access token is required',
    });
  }

  const claims = await jwtService.verifyAccessToken(bearerToken);
  const liveState = await authRepository.findLiveAuthContextByPublicIdAndFamily({
    userPublicId: claims.sub,
    tokenFamilyId: claims.fid,
  });

  if (!liveState || !liveState.user) {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_REVOKED',
      message: 'User account not found or session revoked',
    });
  }

  const { user, family } = liveState;

  if (user.status === 'pending_verification') {
    throw new AppError({
      statusCode: 403,
      code: 'ACCOUNT_PENDING_VERIFICATION',
      message: 'Account email verification is pending',
    });
  }
  if (user.status === 'suspended') {
    throw new AppError({
      statusCode: 403,
      code: 'ACCOUNT_SUSPENDED',
      message: 'Account is suspended',
    });
  }
  if (user.status === 'disabled_pseudonymized') {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_REVOKED',
      message: 'Account is disabled',
    });
  }
  if (user.status !== 'active') {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'Account is not active',
    });
  }

  const liveTokenVersion = normalizeTokenVersionDecimal(user.tokenVersion);
  if (liveTokenVersion !== claims.tv) {
    throw new AppError({
      statusCode: 401,
      code: 'TOKEN_VERSION_STALE',
      message: 'Session token version is no longer valid',
    });
  }

  if (!family || !family.activeSession || family.hasCompromisedOrRevokedRow) {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_REVOKED',
      message: 'Authentication session family has been revoked',
    });
  }

  const activeSession = family.activeSession;
  if (normalizeTokenVersionDecimal(activeSession.tokenVersionSnapshot) !== liveTokenVersion) {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_REVOKED',
      message: 'Active session snapshot does not match current account version',
    });
  }

  const nowMs = now().getTime();
  const idleExpiresAtMs =
    activeSession.idleExpiresAt instanceof Date
      ? activeSession.idleExpiresAt.getTime()
      : Date.parse(activeSession.idleExpiresAt);
  const absoluteExpiresAtMs =
    activeSession.absoluteExpiresAt instanceof Date
      ? activeSession.absoluteExpiresAt.getTime()
      : Date.parse(activeSession.absoluteExpiresAt);

  if (
    !Number.isFinite(idleExpiresAtMs) ||
    !Number.isFinite(absoluteExpiresAtMs) ||
    nowMs >= idleExpiresAtMs ||
    nowMs >= absoluteExpiresAtMs
  ) {
    throw new AppError({
      statusCode: 401,
      code: 'SESSION_EXPIRED',
      message: 'Authentication session has expired',
    });
  }

  return Object.freeze({
    userId: user.id,
    userPublicId: user.publicId,
    status: user.status,
    platformRoles: Object.freeze([...(user.platformRoles ?? [])]),
    tokenVersion: liveTokenVersion,
    tokenFamilyId: claims.fid,
    jti: claims.jti,
  });
}

/**
 * Express middleware authenticating Bearer Access JWT against live DB session/account state.
 */
export function createAuthenticateMiddleware({ jwtService, authRepository, now = () => new Date() } = {}) {
  if (!jwtService || !authRepository) {
    throw new Error('createAuthenticateMiddleware requires jwtService and authRepository');
  }

  return async function authenticateMiddleware(req, res, next) {
    try {
      req.auth = await authenticateAccessRequest({
        authorizationHeader: req.headers?.authorization,
        jwtService,
        authRepository,
        now,
      });
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
