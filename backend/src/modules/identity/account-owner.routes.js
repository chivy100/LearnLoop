import express from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { createCookieCsrfRouteGuard, normalizeExpressMatchPath } from '../../http/middleware/cookie-csrf.js';
import { createAccountOwnerController } from './identity.controller.js';

const BODY_LIMITED = Symbol.for('learnloop.account-owner.close-ip-limited');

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
  const controller = createAccountOwnerController({ accountLifecycleService, cookieSecure, now });
  const csrfGuard = createCookieCsrfRouteGuard({ allowedOrigins });
  const bodyParser = express.json({ limit: jsonBodyLimit, strict: true });
  router.post(
    '/me/delete-request',
    (req, _res, next) => (req[BODY_LIMITED] === true
      ? next()
      : next(new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Account closure limiter is not installed before body parsing' }))),
    csrfGuard,
    authenticateMiddleware,
    accountClosureActorLimiter,
    requireJsonContentType,
    bodyParser,
    jsonParseErrorMapper,
    controller.requestSelfDelete,
  );
  return router;
}
