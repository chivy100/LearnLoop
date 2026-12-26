import express from 'express';
import { createRecipientLookupController } from './support.controller.js';

/** `GET /api/v1/orgs/:orgId/recipients`: rate limited like the other signed-in Growth reads. */
export function createRecipientLookupRouter({ recipientService, authenticateMiddleware, rateLimiters, now = () => new Date() } = {}) {
  if (!recipientService || typeof recipientService.list !== 'function') throw new Error('createRecipientLookupRouter requires a recipient service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('createRecipientLookupRouter requires authenticateMiddleware');
  if (typeof rateLimiters?.personalGrowthIp !== 'function' || typeof rateLimiters?.personalGrowthUser !== 'function') {
    throw new Error('createRecipientLookupRouter requires rate limiters');
  }
  const router = express.Router();
  const controller = createRecipientLookupController({ recipientService, now });

  router.get('/:orgId/recipients', rateLimiters.personalGrowthIp, authenticateMiddleware, rateLimiters.personalGrowthUser, controller.list);
  return router;
}
