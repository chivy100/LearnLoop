import express from 'express';
import { z } from 'zod';
import { AppError, sendSuccess } from '../error-envelope.js';
import { requireRole } from '../middleware/require-role.js';

const querySchema = z.object({
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  actionType: z.string().optional(),
  outcome: z.enum(['success', 'denied', 'failed']).optional(),
  q: z.string().trim().max(100).optional(),
  sortBy: z.enum(['createdAt', 'actionType']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  limit: z.preprocess((value) => value === undefined ? 20 : Number(value), z.union([z.literal(20), z.literal(100)])),
  offset: z.preprocess((value) => value === undefined ? 0 : Number(value), z.number().int().min(0).max(1_000_000)),
}).strict();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseQuery(value) {
  const result = querySchema.safeParse(value);
  if (!result.success) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Audit log query is invalid' });
  return result.data;
}

export function createAuditViewerRouter({ auditQueryService, authenticateMiddleware, scope, now = () => new Date() } = {}) {
  if (typeof auditQueryService?.listOrganization !== 'function' || typeof auditQueryService?.listPlatform !== 'function') throw new Error('Audit viewer router requires audit query service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('Audit viewer router requires authentication');
  if (!['organization', 'platform'].includes(scope)) throw new Error('Audit viewer router requires an explicit scope');
  const router = express.Router();

  if (scope === 'platform') {
    router.get('/audit-logs', authenticateMiddleware, requireRole('platform_admin'), async (req, res) => {
      const query = parseQuery(req.query);
      const result = await auditQueryService.listPlatform({ authContext: req.auth, ...query });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    });
  } else {
    router.get('/:orgId/audit-logs', authenticateMiddleware, async (req, res) => {
      if (!UUID_PATTERN.test(String(req.params.orgId))) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
      const query = parseQuery(req.query);
      const result = await auditQueryService.listOrganization({ authContext: req.auth, orgPublicId: req.params.orgId, ...query });
      return sendSuccess(res, { data: result.items, pagination: result.pagination, requestId: req.requestId, now });
    });
  }

  return router;
}
