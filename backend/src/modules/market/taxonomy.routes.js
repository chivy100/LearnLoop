import express from 'express';
import { requireJsonContentType } from '../../http/error-handler.js';
import { createTaxonomyController } from './taxonomy.controller.js';
import { requireRole } from '../../http/middleware/require-role.js';

export function createTaxonomyRouter({ service, authenticateMiddleware, now = () => new Date() } = {}) {
  if (typeof authenticateMiddleware !== 'function') throw new Error('Taxonomy routes require authentication middleware');
  const controller = createTaxonomyController({ service, now }); const router = express.Router();
  router.get('/', async (req, res) => controller.publicList(req, res));
  const admin = express.Router(); admin.use(authenticateMiddleware, requireRole('platform_admin'));
  admin.get('/', async (req, res) => controller.adminList(req, res));
  admin.post('/roles', requireJsonContentType, async (req, res) => controller.createRole(req, res));
  admin.patch('/roles/:id', requireJsonContentType, async (req, res) => controller.updateRole(req, res));
  admin.post('/skills', requireJsonContentType, async (req, res) => controller.createSkill(req, res));
  admin.patch('/skills/:id', requireJsonContentType, async (req, res) => controller.updateSkill(req, res));
  admin.post('/aliases', requireJsonContentType, async (req, res) => controller.addAlias(req, res));
  admin.delete('/aliases/:id', async (req, res) => controller.removeAlias(req, res));
  admin.post('/requirements', requireJsonContentType, async (req, res) => controller.addRequirement(req, res));
  admin.delete('/requirements', requireJsonContentType, async (req, res) => controller.removeRequirement(req, res));
  admin.post('/:kind/:id/deprecate', requireJsonContentType, async (req, res) => controller.deprecate(req, res));
  router.use('/admin', admin);
  return router;
}

const passThrough = (_req, _res, next) => next();

export function createTaxonomyProposalsRouter({
  service,
  authenticateMiddleware,
  aiSuggestIpLimiter = passThrough,
  aiSuggestActorLimiter = passThrough,
  now = () => new Date(),
} = {}) {
  if (typeof authenticateMiddleware !== 'function') throw new Error('Taxonomy proposal routes require authentication middleware');
  const controller = createTaxonomyController({ service, now }); const router = express.Router();
  router.post('/ai-suggest', aiSuggestIpLimiter, authenticateMiddleware, requireRole('platform_admin'), aiSuggestActorLimiter, requireJsonContentType, async (req, res) => controller.suggestProposals(req, res));
  router.use(authenticateMiddleware, requireRole('platform_admin'));
  router.get('/', async (req, res) => controller.pendingProposals(req, res));
  router.post('/', requireJsonContentType, async (req, res) => controller.createProposal(req, res));
  router.post('/:id/review', requireJsonContentType, async (req, res) => controller.reviewProposal(req, res));
  return router;
}
