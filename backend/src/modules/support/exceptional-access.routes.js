import express from 'express';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { createExceptionalAccessController } from './support.controller.js';

/**
 * Create the Platform Admin router for exceptional identity access.
 * Mounted under `/api/v1/admin` so routes resolve to:
 *   - POST  /api/v1/admin/support/cases/:caseRef/exceptional-access
 *   - GET   /api/v1/admin/support/identity-requests
 *   - POST  /api/v1/admin/support/identity-requests/:requestId/decline
 */
export function createExceptionalAccessRouter({
  exceptionalAccessService,
  authenticateMiddleware,
  jsonBodyLimit = DEFAULT_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (
    !exceptionalAccessService
    || typeof exceptionalAccessService.accessIdentity !== 'function'
    || typeof exceptionalAccessService.listRequests !== 'function'
    || typeof exceptionalAccessService.declineRequest !== 'function'
  ) {
    throw new Error('createExceptionalAccessRouter requires exceptionalAccessService');
  }
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('createExceptionalAccessRouter requires authenticateMiddleware');
  }

  const router = express.Router();
  const bodyParser = [
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
  ];
  const controller = createExceptionalAccessController({ exceptionalAccessService, now });

  router.post(
    '/support/cases/:caseRef/exceptional-access',
    authenticateMiddleware,
    ...bodyParser,
    controller.accessIdentity,
  );

  router.get('/support/identity-requests', authenticateMiddleware, controller.listIdentityRequests);
  router.post('/support/identity-requests/:requestId/decline', authenticateMiddleware, ...bodyParser, controller.declineIdentityRequest);

  return router;
}
