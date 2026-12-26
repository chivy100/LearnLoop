import { AppError } from '../../shared/errors/app-error.js';

/**
 * Route guard for platform roles. Mount after the authenticate middleware, which reads the roles
 * from the database on every request. Services still recheck inside their own transaction, so a
 * role revoked while a request is running cannot slip through.
 */
export function requireRole(...allowedRoles) {
  if (allowedRoles.length === 0) throw new Error('requireRole needs at least one role');
  return function requireRoleMiddleware(req, _res, next) {
    if (!req.auth) {
      return next(new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' }));
    }
    if (!allowedRoles.some((role) => req.auth.platformRoles?.includes(role))) {
      return next(new AppError({ statusCode: 403, code: 'FORBIDDEN', message: 'Required platform role missing' }));
    }
    return next();
  };
}
