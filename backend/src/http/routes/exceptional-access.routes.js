import express from 'express';
import {
  jsonParseErrorMapper,
  requireJsonContentType,
  sendSuccess,
} from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';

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

  router.post(
    '/support/cases/:caseRef/exceptional-access',
    authenticateMiddleware,
    ...bodyParser,
    async (req, res) => {
      const result = await exceptionalAccessService.accessIdentity({
        authContext: req.auth,
        caseRef: req.params?.caseRef,
        body: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  );

  router.patch(
    '/support/cases/:caseRef/audience',
    authenticateMiddleware,
    ...bodyParser,
    async (req, res) => {
      const result = await exceptionalAccessService.narrowAudience({
        authContext: req.auth,
        caseRef: req.params?.caseRef,
        body: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  );

  return router;
}
