import express from 'express';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { createExceptionalAccessController } from './support.controller.js';

/**
 * Create Platform Admin exceptional identity access & audience narrowing router.
 * Mounted under `/api/v1/admin` so routes resolve to:
 *   - POST  /api/v1/admin/support/cases/:caseRef/exceptional-access
 *   - PATCH /api/v1/admin/support/cases/:caseRef/audience
 */
export function createExceptionalAccessRouter({
  exceptionalAccessService,
  authenticateMiddleware,
  jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES,
  now = () => new Date(),
} = {}) {
  if (
    !exceptionalAccessService
    || typeof exceptionalAccessService.accessIdentity !== 'function'
    || typeof exceptionalAccessService.narrowAudience !== 'function'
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

  router.patch(
    '/support/cases/:caseRef/audience',
    authenticateMiddleware,
    ...bodyParser,
    controller.narrowAudience,
  );

  return router;
}
