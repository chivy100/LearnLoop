import express from 'express';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../config/env.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { createAccessLogMiddleware } from './middleware/access-log.js';
import {
  DEFAULT_COOKIE_LIFECYCLE_PATHS,
  createCookieCsrfRouteGuard,
  createLoginJsonCsrfGuard,
  normalizeExpressMatchPath,
} from './middleware/cookie-csrf.js';
import { createSecurityHeadersMiddleware } from './middleware/security-headers.js';
import { jsonParseErrorMapper, notFoundHandler, createGlobalErrorHandler } from './error-handler.js';
import { createHealthRouter } from './health.routes.js';

/**
 * Assemble Express v5 foundation app with this middleware chain:
 * (1) RequestID -> (2) Security Headers (helmet) -> (3) JSON parser + Syntax/Size mapper -> (4) Auth Cookie CSRF route guards -> (5) Routers -> (6) 404 JSON -> (7) Global Error Handler.
 * Note: JSON_BODY_LIMIT_BYTES must be explicitly set for staging/production; omitted in non-prod falls back solely to provisional dev bound.
 */
export function createFoundationApp({
  config,
  logger,
  registerPreBodyMiddleware,
  registerRoutes,
  getReadiness = () => true,
  checkDatabase,
  accessLog = false,
} = {}) {
  const jsonBodyLimit = config?.JSON_BODY_LIMIT_BYTES ?? DEFAULT_JSON_BODY_LIMIT_BYTES;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config?.TRUST_PROXY ?? false);

  app.use(requestIdMiddleware);
  if (accessLog && logger) app.use(createAccessLogMiddleware({ logger }));
  app.use(createSecurityHeadersMiddleware({ appEnv: config?.APP_ENV ?? 'development' }));
  // Answers carry personal data and sign-in tokens, so no browser or proxy may keep a copy.
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  if (typeof registerPreBodyMiddleware === 'function') registerPreBodyMiddleware(app);
  app.use(
    express.json({
      limit: jsonBodyLimit,
      strict: true,
      type(req) {
        // direct-assignment limit and approved security-sensitive admin/closure mutations parse locally only
        // after their pre-body IP bucket and authenticated actor checks.
        let path;
        try {
          path = normalizeExpressMatchPath(req.path);
        } catch {
          return false;
        }
        const method = (req.method || 'GET').toUpperCase();
        if (
          method === 'POST'
          && (/^\/api\/v1\/orgs\/[^/]+\/members$/u.test(path)
            || path === '/api/v1/users/me/delete-request'
            || path === '/api/v1/users/me/password'
            || path === '/api/v1/admin/orgs'
            || /^\/api\/v1\/admin\/orgs\/[^/]+\/org-admins(?:\/revoke)?$/u.test(path)
            || /^\/api\/v1\/admin\/platform-role-requests(?:\/[^/]+\/decision)?$/u.test(path)
            || /^\/api\/v1\/admin\/users\/[^/]+\/closure-requests$/u.test(path)
            || /^\/api\/v1\/admin\/account-closure-requests\/[^/]+\/decision$/u.test(path)
            || /^\/api\/v1\/admin\/security-incidents\/[^/]+\/review$/u.test(path))
        ) return false;
        if (
          method === 'PATCH'
          && (/^\/api\/v1\/admin\/orgs\/[^/]+\/status$/u.test(path)
            || /^\/api\/v1\/admin\/users\/[^/]+\/(?:platform-roles|status)$/u.test(path))
        ) return false;
        return req.is('application/json');
      },
    }),
  );
  app.use(jsonParseErrorMapper);

  if (
    (Array.isArray(config?.CORS_ALLOWED_ORIGINS) && config.CORS_ALLOWED_ORIGINS.length > 0) ||
    (typeof config?.CORS_ALLOWED_ORIGINS === 'string' && config.CORS_ALLOWED_ORIGINS.trim() !== '')
  ) {
    app.all(
      [...DEFAULT_COOKIE_LIFECYCLE_PATHS],
      createCookieCsrfRouteGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS }),
    );
    app.all(
      '/api/v1/auth/login',
      createLoginJsonCsrfGuard({ allowedOrigins: config.CORS_ALLOWED_ORIGINS }),
    );
  }

  app.use('/api/v1', createHealthRouter({ getReadiness, checkDatabase }));

  if (typeof registerRoutes === 'function') {
    registerRoutes(app);
  }

  app.use(notFoundHandler);
  app.use(createGlobalErrorHandler({ logger }));
  return app;
}
