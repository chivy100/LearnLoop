import express from 'express';
import { requireJsonContentType } from '../error-envelope.js';
import { createMarketImportBatchController } from '../controllers/market-import-batch.controller.js';
import { createCsvUploadParser } from '../../modules/market/csv-upload-parser.js';
import { requireRole } from '../middleware/require-role.js';

export function createMarketImportBatchRouter({ service, authenticateMiddleware, now = () => new Date() } = {}) {
  if (typeof authenticateMiddleware !== 'function') {
    throw new Error('Market import batch routes require authentication middleware');
  }
  const controller = createMarketImportBatchController({ service, now });
  const parseCsvUpload = createCsvUploadParser();
  const router = express.Router();
  router.use(authenticateMiddleware, requireRole('platform_admin'));
  router.post('/', requireJsonContentType, async (req, res) => controller.create(req, res));
  router.post('/:batchId/preview', parseCsvUpload, async (req, res) => controller.preview(req, res));
  router.post('/:batchId/confirm', requireJsonContentType, async (req, res) => controller.confirm(req, res));
  router.post('/:batchId/cancel', requireJsonContentType, async (req, res) => controller.cancel(req, res));
  return router;
}
