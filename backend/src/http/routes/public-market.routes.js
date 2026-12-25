import express from 'express';
import { createPublicMarketController } from '../controllers/public-market.controller.js';

const passThrough = (_req, _res, next) => next();

export function createPublicMarketRouter({
  service,
  aiInterpretIpLimiter = passThrough,
  now = () => new Date(),
} = {}) {
  const controller = createPublicMarketController({ service, now }); const router = express.Router();
  router.get('/jobs', async (req, res) => controller.search(req, res));
  router.get('/jobs/:jobId', async (req, res) => controller.getJob(req, res));
  router.get('/reports', async (req, res) => controller.reports(req, res));
  router.post('/reports/:reportId/interpret', aiInterpretIpLimiter, async (req, res) => controller.interpretReport(req, res));
  return router;
}
