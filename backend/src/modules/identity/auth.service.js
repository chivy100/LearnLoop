import { randomUUID } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';
import {
  generateOpaqueRefreshToken,
  hashOpaqueTokenSha256,
} from '../../shared/security/opaque-token.js';
import {
  createPasswordChangeBodySchema,
  createPasswordResetConfirmBodySchema,
  loginBodySchema,
  passwordChangeStructuralSchema,
  parseStrictDto,
  passwordResetConfirmStructuralSchema,
  passwordResetRequestBodySchema,
  registerBodySchema,
  verifyEmailBodySchema,
  verifyEmailResendBodySchema,
} from './auth.schemas.js';
import { hashNewPassword, isArgon2idPhcHash, verifyPasswordHash } from './password.service.js';

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const REFRESH_GRACE_WINDOW_MS = 2000;
const REFRESH_MAX_GRACE_HITS = 2;

function logOperationalEvent(logger, requestId, incidentCode, message = 'Authentication mail delivery failed') {
  try {
    logger?.error?.(message, {
      requestId: requestId || null,
      incidentCode,
    });
  } catch {
    // Logging must not change the API response or hide the primary operation result.
  }
}

function sanitizeUserAgentSummary(rawUserAgent) {
  if (typeof rawUserAgent !== 'string') return null;
  const trimmed = rawUserAgent.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 255);
}

function summarizeIpPrefix(rawIp) {
  if (typeof rawIp !== 'string' || rawIp.trim() === '') return null;
  const ip = rawIp.trim();
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`.slice(0, 64);
    }
  }
  if (ip.includes(':')) {
    const parts = ip.split(':');
    return `${parts.slice(0, 3).join(':')}::/48`.slice(0, 64);
  }
  return ip.slice(0, 64);
}

/**
 * Identity Auth Service orchestrating cleanly with:
 * - Zero Argon2id execution inside DB transaction locks
 * - Dummy Argon2id verification on email miss for anti-enumeration timing parity
 * - Opaque 32-byte Base64URL + SHA-256 tokens (zero plaintext token persisted or logged)
 * - grace window (<= 2s, grace_hit_count < 2 -> 409 Retry-After: 1, fail-closed)
 * - Dual-credential Logout-All + idempotent family-revoking Logout Opt A
 */
export function createAuthService({
  config,
  authRepository,
  jwtService,
  mailer,
  outbox = null,
  dispatcher = null,
  logger = null,
  now = () => new Date(),
} = {}) {
  if (!config || !authRepository || !jwtService || !mailer) {
    throw new Error('createAuthService requires config, authRepository, jwtService, and mailer');
  }

  let dummyArgon2idHashPromise = null;
  function getDummyArgon2idHash() {
    if (!dummyArgon2idHashPromise) {
      dummyArgon2idHashPromise = hashNewPassword('LearnLoopDummyTimingParitySecret#2026');
    }
    return dummyArgon2idHashPromise;
  }

  // For endpoints that answer the same whether or not the account exists: a failure is only logged,
  // and a slow transport is not waited for.
  async function deliverNeutrally(send, requestId, incidentCode) {
    const delivery = Promise.resolve().then(send).catch(() => logOperationalEvent(logger, requestId, incidentCode));
    if (!mailer.deliversInBackground) await delivery;
  }

  async function queueNeutrally(emailNormalized, kind, requestId) {
    await outbox.enqueueByEmail({ emailNormalized, kind, requestId, now: now() });
    void dispatcher?.kick();
    return { accepted: true };
  }

  async function register({ payload, requestId }) {
    const dto = parseStrictDto(registerBodySchema, payload);

    // Check mailer transport BEFORE opening DB transaction or inserting pending_verification user
    if (mailer.mode === 'disabled' || typeof mailer.sendVerificationEmail !== 'function') {
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Mail transport is disabled in current environment configuration',
      });
    }

    const currentNow = now();
    const publicId = randomUUID();

    // Hash password OUTSIDE any DB lock
    const passwordHash = await hashNewPassword(dto.password, {
      email: dto.email,
      displayName: dto.displayName,
    });

    const rawVerificationToken = generateOpaqueRefreshToken();
    const verificationTokenHash = hashOpaqueTokenSha256(rawVerificationToken);
    const verificationExpiresAt = new Date(currentNow.getTime() + EMAIL_VERIFY_TTL_MS);

    let created;
    try {
      created = await authRepository.registerLearner({
        publicId,
        emailNormalized: dto.email,
        emailDisplay: dto.email,
        displayName: dto.displayName,
        passwordHash,
        verificationTokenHash,
        verificationExpiresAt,
        requestId,
        now: currentNow,
        ...(outbox && { afterInsert: (tx, { userId }) => outbox.enqueueInTransaction(tx, { userId, kind: 'email_verification', now: currentNow }) }),
        });
    } catch (error) {
      // 1062: another request inserted the same address between the check and the insert.
      if (error?.code !== 'DUPLICATE_RESOURCE' && error?.errno !== 1062) throw error;
      // The address is already registered. The password just typed is never stored, and one stored for an
      // unverified account is discarded: only the owner of the mailbox can set a password, from the link.
      await authRepository.discardUnverifiedPassword({ emailNormalized: dto.email, now: currentNow });
      if (typeof mailer.sendPasswordResetEmail === 'function') {
        await requestPasswordReset({ payload: { email: dto.email }, requestId });
      }
      return {
        user: { publicId, email: dto.email, displayName: dto.displayName, status: 'pending_verification' },
        verificationEmail: 'queued',
      };
    }

    const user = {
      publicId: created.publicId,
      email: created.emailNormalized,
      displayName: created.displayName,
      status: created.status,
    };
    if (outbox) {
      // Not awaited: the request must not wait for the mail server.
      void dispatcher?.kick();
      return { user, verificationEmail: 'queued' };
    }

    // Post-TX side effect: deliver raw one-time token ONLY via Mailer delivery payload (0 raw token logged/audited)
    // A failure is only logged: reporting it would tell a new address apart from a registered one.
    await deliverNeutrally(() => mailer.sendVerificationEmail({
      toEmail: dto.email,
      publicActionRef: requestId || publicId,
      oneTimeToken: rawVerificationToken,
      expiresAt: verificationExpiresAt,
      redactedTokenPreview: '[REDACTED]',
    }), requestId, 'AUTH_VERIFICATION_DELIVERY_FAILED');

    return { user, verificationEmail: 'queued' };
  }

  async function verifyEmail({ payload, requestId }) {
    const dto = parseStrictDto(verifyEmailBodySchema, payload);
    const tokenHash = hashOpaqueTokenSha256(dto.token);
    if (!tokenHash) {
      throw new AppError({
        statusCode: 401,
        code: 'TOKEN_INVALID_OR_EXPIRED',
        message: 'Email verification token is invalid or expired',
      });
    }

    const verified = await authRepository.verifyEmailToken({
      tokenHash,
      requestId,
      now: now(),
    });

    return { verified: verified.verified };
  }

  async function resendEmailVerification({ payload, requestId }) {
    const dto = parseStrictDto(verifyEmailResendBodySchema, payload);

    if (mailer.mode === 'disabled' || typeof mailer.sendVerificationEmail !== 'function') {
      return { accepted: true };
    }

    if (outbox) return queueNeutrally(dto.email, 'email_verification', requestId);

    const currentNow = now();
    const rawVerificationToken = generateOpaqueRefreshToken();
    const tokenHash = hashOpaqueTokenSha256(rawVerificationToken);
    const expiresAt = new Date(currentNow.getTime() + EMAIL_VERIFY_TTL_MS);
    const issued = await authRepository.resendEmailVerification({
      emailNormalized: dto.email,
      tokenHash,
      expiresAt,
      requestId,
      now: currentNow,
    });

    if (issued.issued) {
      await deliverNeutrally(() => mailer.sendVerificationEmail({
        toEmail: issued.emailNormalized,
        publicActionRef: requestId || issued.userPublicId,
        oneTimeToken: rawVerificationToken,
        expiresAt,
        redactedTokenPreview: '[REDACTED]',
      }), requestId, 'AUTH_VERIFICATION_RESEND_DELIVERY_FAILED');
    } else if (issued.passwordRequired) {
      await requestPasswordReset({ payload: { email: dto.email }, requestId });
    }

    return { accepted: true };
  }

  /** A fresh session for this device: what is stored, and the one value that only the cookie carries. */
  function newSession({ userAgent, ip, currentNow }) {
    const rawRefreshToken = generateOpaqueRefreshToken();
    const absTtlMs = config.REFRESH_ABSOLUTE_TTL_SECONDS * 1000;
    const maxAgeMs = Math.min(config.REFRESH_IDLE_TTL_SECONDS * 1000, absTtlMs);
    return {
      rawRefreshToken,
      maxAgeMs,
      tokenFamilyId: randomUUID(),
      refreshTokenHash: hashOpaqueTokenSha256(rawRefreshToken),
      idleExpiresAt: new Date(currentNow.getTime() + maxAgeMs),
      absoluteExpiresAt: new Date(currentNow.getTime() + absTtlMs),
      userAgentSummary: sanitizeUserAgentSummary(userAgent),
      ipPrefix: summarizeIpPrefix(ip),
    };
  }

  async function login({ payload, userAgent, ip, requestId }) {
    const dto = parseStrictDto(loginBodySchema, payload);
    const currentNow = now();

    const candidate = await authRepository.findLoginCandidateByEmail(dto.email);
    const hashToCheck = isArgon2idPhcHash(candidate?.passwordHash) ? candidate.passwordHash : await getDummyArgon2idHash();

    // Run Argon2id verify OUTSIDE any DB lock with timing parity even when account does not exist
    const passwordMatches = await verifyPasswordHash({
      encodedHash: hashToCheck,
      rawPassword: dto.password,
    });

    const logFailure = async (reasonCode) => {
      if (typeof authRepository.recordLoginFailure !== 'function') return;
      try {
        await authRepository.recordLoginFailure({
          userPublicId: candidate?.publicId ?? null,
          reasonCode,
          requestId,
        });
      } catch {
        logOperationalEvent(logger, requestId, 'AUTH_LOGIN_FAILURE_AUDIT_ERROR', 'A failed sign-in could not be written to the audit log');
      }
    };

    if (!candidate || !candidate.passwordHash || !passwordMatches || candidate.status === 'disabled_pseudonymized') {
      await logFailure(candidate?.status === 'disabled_pseudonymized' ? 'account_closed' : 'invalid_credentials');
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }

    if (candidate.status === 'pending_verification') {
      await logFailure('pending_verification');
      throw new AppError({
        statusCode: 403,
        code: 'ACCOUNT_PENDING_VERIFICATION',
        message: 'Account email verification is pending',
      });
    }
    if (candidate.status === 'suspended') {
      await logFailure('account_suspended');
      throw new AppError({
        statusCode: 403,
        code: 'ACCOUNT_SUSPENDED',
        message: 'Account is suspended',
      });
    }
    if (candidate.status !== 'active') {
      await logFailure('account_not_active');
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'Account is not active',
      });
    }

    const { rawRefreshToken, maxAgeMs, ...session } = newSession({ userAgent, ip, currentNow });
    const sessionResult = await authRepository.createLoginSession({
      userId: candidate.id,
      ...session,
      requestId,
      now: currentNow,
    });

    const jwtResult = await jwtService.issueAccessToken({
      userPublicId: sessionResult.user.publicId,
      tokenFamilyId: session.tokenFamilyId,
      tokenVersion: sessionResult.user.tokenVersion,
    });

    return {
      responseBody: {
        accessToken: jwtResult.accessToken,
        tokenType: 'Bearer',
        expiresIn: jwtResult.expiresInSeconds,
        user: {
          publicId: sessionResult.user.publicId,
          email: sessionResult.user.email,
          displayName: sessionResult.user.displayName,
          status: sessionResult.user.status,
        },
        platformRoles: sessionResult.platformRoles,
        orgContexts: sessionResult.orgContexts,
      },
      refreshCookie: {
        rawRefreshToken,
        maxAgeMs,
      },
    };
  }

  async function refresh({ rawRefreshToken, userAgent, ip, requestId }) {
    if (typeof rawRefreshToken !== 'string' || rawRefreshToken.trim() === '') {
      throw new AppError({
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Refresh session cookie is missing',
      });
    }

    const currentNow = now();
    const presentedTokenHash = hashOpaqueTokenSha256(rawRefreshToken);
    const newRawRefreshToken = generateOpaqueRefreshToken();
    const newRefreshTokenHash = hashOpaqueTokenSha256(newRawRefreshToken);

    let rotated;
    try {
      rotated = await authRepository.rotateRefreshSession({
        presentedTokenHash,
        newRefreshTokenHash,
        idleTtlSeconds: config.REFRESH_IDLE_TTL_SECONDS,
        graceWindowMs: REFRESH_GRACE_WINDOW_MS,
        maxGraceHits: REFRESH_MAX_GRACE_HITS,
        userAgentSummary: sanitizeUserAgentSummary(userAgent),
        ipPrefix: summarizeIpPrefix(ip),
        requestId,
        now: currentNow,
      });
    } catch (err) {
      // NEVER clear cookie on 409 CONCURRENT_REFRESH_RETRY (Tab 1's T1 cookie in jar must stay alive!)
      // Clear cookie on fatal terminal 401 TOKEN_REUSE_DETECTED / SESSION_REVOKED / SESSION_EXPIRED / TOKEN_VERSION_STALE / 403
      if (
        err instanceof AppError &&
        (err.statusCode === 401 || err.statusCode === 403)
      ) {
        err.clearRefreshCookie = true;
      }
      throw err;
    }

    const jwtResult = await jwtService.issueAccessToken({
      userPublicId: rotated.userPublicId,
      tokenFamilyId: rotated.tokenFamilyId,
      tokenVersion: rotated.tokenVersion,
    });

    return {
      responseBody: {
        accessToken: jwtResult.accessToken,
        tokenType: 'Bearer',
        expiresIn: jwtResult.expiresInSeconds,
      },
      refreshCookie: {
        rawRefreshToken: newRawRefreshToken,
        maxAgeMs: rotated.cookieMaxAgeMs,
      },
    };
  }

  async function logout({ rawRefreshToken, requestId }) {
    const refreshTokenHash = rawRefreshToken ? hashOpaqueTokenSha256(rawRefreshToken) : null;
    await authRepository.logoutSessionByTokenHash({
      refreshTokenHash,
      requestId,
      now: now(),
    });
    return { loggedOut: true };
  }

  async function logoutAll({ authContext, rawRefreshToken, requestId }) {
    if (!authContext || !authContext.userId) {
      throw new AppError({
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Valid Bearer access token is required for logout-all',
      });
    }
    const optionalCookieHash = rawRefreshToken ? hashOpaqueTokenSha256(rawRefreshToken) : null;
    await authRepository.logoutAllSessions({
      userId: authContext.userId,
      expectedTokenVersion: authContext.tokenVersion,
      optionalCookieHash,
      requestId,
      now: now(),
    });
    return { loggedOutAll: true };
  }

  async function requestPasswordReset({ payload, requestId }) {
    const dto = parseStrictDto(passwordResetRequestBodySchema, payload);

    // When mail transport is disabled, return neutral 202 with ZERO DB mutation/token creation/audit
    if (mailer.mode === 'disabled' || typeof mailer.sendPasswordResetEmail !== 'function') {
      return { accepted: true };
    }

    if (outbox) return queueNeutrally(dto.email, 'password_reset', requestId);

    const currentNow = now();
    const rawResetToken = generateOpaqueRefreshToken();
    const tokenHash = hashOpaqueTokenSha256(rawResetToken);
    const expiresAt = new Date(currentNow.getTime() + PASSWORD_RESET_TTL_MS);

    const issued = await authRepository.issuePasswordResetToken({
      emailNormalized: dto.email,
      tokenHash,
      expiresAt,
      requestId,
      now: currentNow,
    });

    if (issued.issued) {
      // Transport failures may occur after delivery; preserve the committed token through its TTL.
      await deliverNeutrally(() => mailer.sendPasswordResetEmail({
        toEmail: issued.emailNormalized,
        publicActionRef: requestId || issued.userPublicId,
        oneTimeToken: rawResetToken,
        expiresAt,
        redactedTokenPreview: '[REDACTED]',
      }), requestId, 'AUTH_PASSWORD_RESET_DELIVERY_FAILED');
    }

    return { accepted: true };
  }

  async function confirmPasswordReset({ payload, requestId }) {
    // Structural check ONLY first so invalid/used/expired reset tokens return 401 INVALID_RESET_TOKEN
    // rather than being masked by Password Policy 422 WEAK_OR_BLOCKED_PASSWORD
    const baseDto = parseStrictDto(passwordResetConfirmStructuralSchema, payload);
    const tokenHash = hashOpaqueTokenSha256(baseDto.token);
    if (!tokenHash) {
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or expired',
      });
    }

    // Lookup user email/displayName and verify token state BEFORE applying Password Policy V1
    const resetContext = await authRepository.findResetContextByTokenHash(tokenHash);
    if (!resetContext) {
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or expired',
      });
    }

    const currentNow = now();
    const expiresMs =
      resetContext.expiresAt instanceof Date
        ? resetContext.expiresAt.getTime()
        : Date.parse(resetContext.expiresAt);

    if (
      resetContext.tokenPurpose !== 'password_reset' ||
      resetContext.consumedAt !== null ||
      resetContext.revokedAt !== null ||
      !Number.isFinite(expiresMs) ||
      currentNow.getTime() >= expiresMs ||
      !['active', 'pending_verification'].includes(resetContext.userStatus)
    ) {
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or expired',
      });
    }

    const contextDto = parseStrictDto(
      createPasswordResetConfirmBodySchema({
        email: resetContext.emailNormalized,
        displayName: resetContext.displayName,
      }),
      payload,
    );

    const newPasswordHash = await hashNewPassword(contextDto.newPassword, {
      email: resetContext.emailNormalized,
      displayName: resetContext.displayName,
    });

    const confirmed = await authRepository.confirmPasswordReset({
      tokenHash,
      newPasswordHash,
      requestId,
      now: now(),
    });

    return { passwordReset: confirmed.passwordReset };
  }

  /** A signed-in person changes their own password. The old one is asked for, and every other device is signed out. */
  async function changePassword({ authContext, payload, userAgent, ip, requestId }) {
    if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
    const { currentPassword } = parseStrictDto(passwordChangeStructuralSchema, payload);
    const account = await authRepository.findPasswordContext(authContext.userId);
    if (!account || account.status !== 'active') throw new AppError({ statusCode: 401, code: 'SESSION_REVOKED', message: 'User account is not active' });

    // Both Argon2id runs happen outside the transaction, like sign-in.
    const matches = isArgon2idPhcHash(account.passwordHash) && await verifyPasswordHash({ encodedHash: account.passwordHash, rawPassword: currentPassword });
    if (!matches) {
      await authRepository.recordPasswordChangeRefused({ userId: authContext.userId, userPublicId: account.publicId, requestId });
      throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'The current password is not correct' });
    }
    const owner = { email: account.emailNormalized, displayName: account.displayName };
    const { newPassword } = parseStrictDto(createPasswordChangeBodySchema(owner), payload);
    if (newPassword === currentPassword) {
      throw new AppError({ statusCode: 422, code: 'PASSWORD_UNCHANGED', message: 'The new password is the same as the current one', details: [{ field: 'newPassword', issue: 'PASSWORD_UNCHANGED' }] });
    }
    const newPasswordHash = await hashNewPassword(newPassword, owner);

    const currentNow = now();
    const { rawRefreshToken, maxAgeMs, ...session } = newSession({ userAgent, ip, currentNow });
    const changed = await authRepository.changePassword({
      userId: authContext.userId,
      expectedTokenVersion: authContext.tokenVersion,
      verifiedPasswordHash: account.passwordHash,
      newPasswordHash,
      ...session,
      requestId,
      now: currentNow,
      ...(outbox && { afterChange: (tx, { userId }) => outbox.enqueueInTransaction(tx, { userId, kind: 'password_changed', now: currentNow }) }),
    });
    if (outbox) void dispatcher?.kick();
    else if (mailer.mode !== 'disabled' && typeof mailer.sendPasswordChangedEmail === 'function') {
      await deliverNeutrally(() => mailer.sendPasswordChangedEmail({ toEmail: account.emailNormalized, publicActionRef: requestId || account.publicId }), requestId, 'AUTH_PASSWORD_CHANGED_DELIVERY_FAILED');
    }

    const jwtResult = await jwtService.issueAccessToken({
      userPublicId: changed.userPublicId,
      tokenFamilyId: session.tokenFamilyId,
      tokenVersion: changed.tokenVersion,
    });
    return {
      responseBody: { passwordChanged: true, accessToken: jwtResult.accessToken, tokenType: 'Bearer', expiresIn: jwtResult.expiresInSeconds },
      refreshCookie: { rawRefreshToken, maxAgeMs },
    };
  }

  async function getMyContexts({ authContext }) {
    if (!authContext || !authContext.userPublicId) {
      throw new AppError({
        statusCode: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
    }
    return authRepository.getLiveUserContextsByPublicId(authContext.userPublicId);
  }

  return Object.freeze({
    register,
    verifyEmail,
    resendEmailVerification,
    login,
    refresh,
    logout,
    logoutAll,
    requestPasswordReset,
    confirmPasswordReset,
    changePassword,
    getMyContexts,
  });
}
