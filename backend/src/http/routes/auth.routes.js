import express from 'express';
import { requireJsonContentType, sendSuccess } from '../error-envelope.js';
import {
  createCookieCsrfRouteGuard,
  createLoginJsonCsrfGuard,
} from '../middleware/cookie-csrf.js';
import {
  clearRefreshCookie,
  extractRefreshTokenFromCookieHeader,
  setRefreshCookie,
} from '../security/refresh-cookie.js';

/**
 * Create Express router for `/api/v1/auth` covering canonical endpoints:
 * - POST /register
 * - POST /verify-email
 * - POST /login (Login Origin Policy + rate limits + non-POST 403 FORBIDDEN)
 * - POST /refresh (Cookie CSRF + rate limits + atomic rotation)
 * - POST /logout & POST /logout-all (Cookie CSRF + Dual-Credential /logout-all)
 * - POST /password-reset/request & POST /password-reset/confirm
 */
export function createAuthRouter({
  config,
  authService,
  authenticateMiddleware,
  rateLimiters,
  now = () => new Date(),
} = {}) {
  if (!config || !authService || !authenticateMiddleware || !rateLimiters) {
    throw new Error('createAuthRouter requires config, authService, authenticateMiddleware, and rateLimiters');
  }

  const router = express.Router();
  const cookieSecure = Boolean(config.COOKIE_SECURE);
  const loginGuard = createLoginJsonCsrfGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS });
  const cookieLifecycleGuard = createCookieCsrfRouteGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS });

  // POST /api/v1/auth/register
  router.post(
    '/register',
    requireJsonContentType,
    rateLimiters.registerIp,
    async (req, res) => {
      const data = await authService.register({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 201,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  // POST /api/v1/auth/verify-email
  router.post(
    '/verify-email',
    requireJsonContentType,
    rateLimiters.verifyEmailIp,
    async (req, res) => {
      const data = await authService.verifyEmail({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  router.post(
    '/verify-email/resend',
    requireJsonContentType,
    rateLimiters.verifyEmailResendIp,
    rateLimiters.verifyEmailResendIpEmail,
    async (req, res) => {
      const data = await authService.resendEmailVerification({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 202,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  // POST /api/v1/auth/login
  router.all('/login', loginGuard);
  router.post(
    '/login',
    rateLimiters.loginIp,
    rateLimiters.loginIpEmail,
    async (req, res) => {
      const { responseBody, refreshCookie } = await authService.login({
        payload: req.body,
        userAgent: req.headers?.['user-agent'],
        ip: req.ip || req.socket?.remoteAddress,
        requestId: req.requestId,
      });
      setRefreshCookie(res, {
        rawRefreshToken: refreshCookie.rawRefreshToken,
        secure: cookieSecure,
        maxAgeMs: refreshCookie.maxAgeMs,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data: responseBody,
        requestId: req.requestId,
        now,
      });
    },
  );

  // Enforce strict Cookie CSRF on cookie-authenticated lifecycle routes even when mounted standalone
  router.all(['/refresh', '/logout', '/logout-all'], cookieLifecycleGuard);

  // POST /api/v1/auth/refresh
  router.post(
    '/refresh',
    rateLimiters.refreshIp,
    rateLimiters.refreshIpTokenPrefix,
    async (req, res) => {
      const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
      try {
        const { responseBody, refreshCookie } = await authService.refresh({
          rawRefreshToken,
          userAgent: req.headers?.['user-agent'],
          ip: req.ip || req.socket?.remoteAddress,
          requestId: req.requestId,
        });
        setRefreshCookie(res, {
          rawRefreshToken: refreshCookie.rawRefreshToken,
          secure: cookieSecure,
          maxAgeMs: refreshCookie.maxAgeMs,
        });
        return sendSuccess(res, {
          statusCode: 200,
          data: responseBody,
          requestId: req.requestId,
          now,
        });
      } catch (err) {
        if (err?.clearRefreshCookie) {
          clearRefreshCookie(res, { secure: cookieSecure });
        }
        throw err;
      }
    },
  );

  // POST /api/v1/auth/logout (idempotent 200 OK + clear cookie, RL-3 60/15m IP)
  router.post('/logout', rateLimiters.logoutIp, async (req, res) => {
    const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
    const data = await authService.logout({
      rawRefreshToken,
      requestId: req.requestId,
    });
    clearRefreshCookie(res, { secure: cookieSecure });
    return sendSuccess(res, {
      statusCode: 200,
      data,
      requestId: req.requestId,
      now,
    });
  });

  // POST /api/v1/auth/logout-all (RL-3 60/15m IP + Dual Credential Bearer/Origin/CSRF + mismatch cookie check)
  router.post('/logout-all', rateLimiters.logoutAllIp, authenticateMiddleware, async (req, res) => {
    const rawRefreshToken = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
    const data = await authService.logoutAll({
      authContext: req.auth,
      rawRefreshToken,
      requestId: req.requestId,
    });
    clearRefreshCookie(res, { secure: cookieSecure });
    return sendSuccess(res, {
      statusCode: 200,
      data,
      requestId: req.requestId,
      now,
    });
  });

  // POST /api/v1/auth/password-reset/request & /confirm
  router.post(
    '/password-reset/request',
    requireJsonContentType,
    rateLimiters.passwordResetRequestIp,
    rateLimiters.passwordResetRequestIpEmail,
    async (req, res) => {
      const data = await authService.requestPasswordReset({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 202,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  router.post(
    '/password-reset/confirm',
    requireJsonContentType,
    rateLimiters.passwordResetConfirmIp,
    async (req, res) => {
      const data = await authService.confirmPasswordReset({
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  return router;
}

/**
 * Create Express router for `/api/v1/me` covering canonical (`GET /api/v1/me/contexts`).
 * Enforces RL-AUTH-STD: IP limiter -> authenticateMiddleware -> authenticated-user limiter -> handler.
 */
export function createMeContextsRouter({
  authService,
  authenticateMiddleware,
  rateLimiters,
  now = () => new Date(),
} = {}) {
  if (!authService || !authenticateMiddleware || !rateLimiters?.meContextsIp || !rateLimiters?.meContextsUser) {
    throw new Error('createMeContextsRouter requires authService, authenticateMiddleware, and rateLimiters');
  }

  const router = express.Router();
  router.get(
    '/contexts',
    rateLimiters.meContextsIp,
    authenticateMiddleware,
    rateLimiters.meContextsUser,
    async (req, res) => {
      const data = await authService.getMyContexts({ authContext: req.auth });
      return sendSuccess(res, {
        statusCode: 200,
        data,
        requestId: req.requestId,
        now,
      });
    },
  );

  return router;
}
