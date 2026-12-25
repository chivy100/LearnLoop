import express from 'express';
import { requireJsonContentType } from '../error-envelope.js';
import { createWatchlistsController } from '../controllers/watchlists.controller.js';

export function createWatchlistsRouter({ service, authenticateMiddleware, now = () => new Date() } = {}) {
  if (typeof authenticateMiddleware !== 'function') throw new Error('Watchlists routes require authentication middleware');
  const controller = createWatchlistsController({ service, now });
  const router = express.Router();
  router.use(authenticateMiddleware);
  router.get('/', async (req, res) => controller.list(req, res));
  router.post('/', requireJsonContentType, async (req, res) => controller.create(req, res));
  router.get('/:watchlistId', async (req, res) => controller.get(req, res));
  router.patch('/:watchlistId', requireJsonContentType, async (req, res) => controller.update(req, res));
  router.delete('/:watchlistId', async (req, res) => controller.delete(req, res));
  router.post('/:watchlistId/items', requireJsonContentType, async (req, res) => controller.addItem(req, res));
  router.delete('/:watchlistId/items/:itemId', async (req, res) => controller.removeItem(req, res));
  return router;
}
