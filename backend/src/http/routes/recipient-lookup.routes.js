import express from 'express';
import { AppError, sendSuccess } from '../error-envelope.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** `GET /api/v1/orgs/:orgId/recipients`: rate limited like the other signed-in Growth reads. */
export function createRecipientLookupRouter({ recipientService, authenticateMiddleware, rateLimiters, now = () => new Date() } = {}) {
  if (!recipientService || typeof recipientService.list !== 'function') throw new Error('createRecipientLookupRouter requires a recipient service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('createRecipientLookupRouter requires authenticateMiddleware');
  if (typeof rateLimiters?.personalGrowthIp !== 'function' || typeof rateLimiters?.personalGrowthUser !== 'function') {
    throw new Error('createRecipientLookupRouter requires rate limiters');
  }
  const router = express.Router();
  router.get('/:orgId/recipients', rateLimiters.personalGrowthIp, authenticateMiddleware, rateLimiters.personalGrowthUser, async (req, res) => {
    if (!UUID_PATTERN.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
    const data = await recipientService.list({ authContext: req.auth, organizationPublicId: req.params.orgId, query: req.query });
    res.set('Cache-Control', 'no-store');
    return sendSuccess(res, { data, requestId: req.requestId, now });
  });
  return router;
}
