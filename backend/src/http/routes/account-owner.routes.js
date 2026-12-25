import express from 'express';
import { z } from 'zod';
import { AppError, jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { createCookieCsrfRouteGuard, normalizeExpressMatchPath } from '../middleware/cookie-csrf.js';
import { clearRefreshCookie } from '../security/refresh-cookie.js';

const BODY_LIMITED = Symbol.for('learnloop.account-owner.close-ip-limited');
const closeBody = z.object({ confirmation: z.literal(true), currentPassword: z.string().min(1).max(128) }).strict();

export function createAccountOwnerIpPreParserMiddleware({ accountClosureIpLimiter } = {}) {
  if (typeof accountClosureIpLimiter !== 'function') throw new Error('Account closure requires an approved IP limiter');
  return function accountOwnerPreParser(req, res, next) {
    let path;
    try {
      path = normalizeExpressMatchPath(req.path);
    } catch (error) {
      return next(error);
    }
    if ((req.method || 'GET').toUpperCase() !== 'POST' || path !== '/me/delete-request') return next();
    return accountClosureIpLimiter(req, res, (error) => {
      if (error) return next(error);
      req[BODY_LIMITED] = true;
      return next();
    });
  };
}

export function createAccountOwnerRouter({ accountLifecycleService, authenticateMiddleware, accountClosureActorLimiter, allowedOrigins, cookieSecure = false, jsonBodyLimit, now = () => new Date() } = {}) {
  if (typeof accountLifecycleService?.selfDelete !== 'function') throw new Error('Account owner router requires self-delete service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('Account owner router requires authentication');
  if (typeof accountClosureActorLimiter !== 'function') throw new Error('Account closure requires an approved actor limiter');
  const router = express.Router();
  const csrfGuard = createCookieCsrfRouteGuard({ allowedOrigins });
  const bodyParser = express.json({ limit: jsonBodyLimit, strict: true });
  router.post('/me/delete-request', (req, _res, next) => req[BODY_LIMITED] === true
    ? next()
    : next(new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Account closure limiter is not installed before body parsing' })),
  csrfGuard,
  authenticateMiddleware,
  accountClosureActorLimiter,
  requireJsonContentType,
  bodyParser,
  jsonParseErrorMapper,
  async (req, res) => {
    const parsed = closeBody.safeParse(req.body);
    if (!parsed.success) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Validation failed for request payload', details: parsed.error.issues.map((issue) => ({ field: issue.path.join('.'), issue: issue.code, message: issue.message })) });
    const result = await accountLifecycleService.selfDelete({ authContext: req.auth, ...parsed.data, requestId: req.requestId });
    clearRefreshCookie(res, { secure: cookieSecure });
    return sendSuccess(res, { statusCode: 200, data: result.data, requestId: req.requestId, now });
  });
  return router;
}
