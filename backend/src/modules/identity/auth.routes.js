import express from 'express';
import { z } from 'zod';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { validate } from '../../http/middleware/validate.js';
import {
  createCookieCsrfRouteGuard,
  createLoginJsonCsrfGuard,
} from '../../http/middleware/cookie-csrf.js';
import { createIdentityController } from './identity.controller.js';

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
  const controller = createIdentityController({ config, authService, now });
  const loginGuard = createLoginJsonCsrfGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS });
  const cookieLifecycleGuard = createCookieCsrfRouteGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS });

  // POST /api/v1/auth/register
  router.post(
    '/register',
    requireJsonContentType,
    rateLimiters.registerIp,
    controller.register,
  );

  // POST /api/v1/auth/verify-email
  router.post(
    '/verify-email',
    requireJsonContentType,
    rateLimiters.verifyEmailIp,
    controller.verifyEmail,
  );

  router.post(
    '/verify-email/resend',
    requireJsonContentType,
    rateLimiters.verifyEmailResendIp,
    rateLimiters.verifyEmailResendIpEmail,
    controller.resendEmailVerification,
  );

  // POST /api/v1/auth/login
  router.all('/login', loginGuard);
  router.post(
    '/login',
    rateLimiters.loginIp,
    rateLimiters.loginIpEmail,
    ...(typeof rateLimiters.loginEmail === 'function' ? [rateLimiters.loginEmail] : []),
    controller.login,
  );

  // Enforce strict Cookie CSRF on cookie-authenticated lifecycle routes even when mounted standalone
  router.all(['/refresh', '/logout', '/logout-all'], cookieLifecycleGuard);

  // POST /api/v1/auth/refresh
  router.post(
    '/refresh',
    rateLimiters.refreshIp,
    rateLimiters.refreshIpTokenPrefix,
    controller.refresh,
  );

  // POST /api/v1/auth/logout (idempotent 200 OK + clear cookie, 60/15m IP)
  router.post('/logout', rateLimiters.logoutIp, controller.logout);

  // POST /api/v1/auth/logout-all (60/15m IP + Dual Credential Bearer/Origin/CSRF + mismatch cookie check)
  router.post('/logout-all', rateLimiters.logoutAllIp, authenticateMiddleware, controller.logoutAll);

  // POST /api/v1/auth/password-reset/request & /confirm
  router.post(
    '/password-reset/request',
    requireJsonContentType,
    rateLimiters.passwordResetRequestIp,
    rateLimiters.passwordResetRequestIpEmail,
    ...(typeof rateLimiters.passwordResetRequestEmail === 'function' ? [rateLimiters.passwordResetRequestEmail] : []),
    controller.requestPasswordReset,
  );

  router.post(
    '/password-reset/confirm',
    requireJsonContentType,
    rateLimiters.passwordResetConfirmIp,
    controller.confirmPasswordReset,
  );

  return router;
}

/**
 * Create Express router for `/api/v1/me`: `GET /contexts`, and `POST /contexts/roles-seen` once the
 * person has read which roles an organization gave them.
 * Enforces standard authenticated rate limit: IP limiter -> authenticateMiddleware -> authenticated-user limiter -> handler.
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
  const controller = createIdentityController({ config: {}, authService, now });
  router.get(
    '/contexts',
    rateLimiters.meContextsIp,
    authenticateMiddleware,
    rateLimiters.meContextsUser,
    controller.getMyContexts,
  );
  router.post(
    '/contexts/roles-seen',
    rateLimiters.meContextsIp,
    authenticateMiddleware,
    rateLimiters.meContextsUser,
    requireJsonContentType,
    express.json({ limit: DEFAULT_JSON_BODY_LIMIT_BYTES, strict: true }),
    jsonParseErrorMapper,
    validate({ body: z.strictObject({ seenUntil: z.iso.datetime() }) }),
    controller.markRolesSeen,
  );

  return router;
}
