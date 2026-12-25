import express from 'express';
import { requireJsonContentType } from '../error-envelope.js';
import { createMarketSourceController } from '../controllers/market-source.controller.js';
import { requireRole } from '../middleware/require-role.js';

export function createMarketSourceRouter({ service, authenticateMiddleware, now = () => new Date() } = {}) {
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('Market source routes require authentication middleware');
  }
  const controller = createMarketSourceController({ service, now });
  const router = express.Router();
  router.use(authenticateMiddleware, requireRole('platform_admin'));
  router.get('/', async (req, res) => controller.list(req, res));
  router.get('/:sourceId', async (req, res) => controller.get(req, res));
  router.post('/', requireJsonContentType, async (req, res) => controller.create(req, res));
  router.patch('/:sourceId', requireJsonContentType, async (req, res) => controller.patch(req, res));
  return router;
}
