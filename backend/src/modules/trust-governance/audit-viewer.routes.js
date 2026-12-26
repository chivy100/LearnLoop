import express from 'express';
import { requireRole } from '../../http/middleware/require-role.js';
import { createAuditViewerController } from './trust-governance.controller.js';

export function createAuditViewerRouter({ auditQueryService, authenticateMiddleware, scope, now = () => new Date() } = {}) {
  if (typeof auditQueryService?.listOrganization !== 'function' || typeof auditQueryService?.listPlatform !== 'function') throw new Error('Audit viewer router requires audit query service');
  if (typeof authenticateMiddleware !== 'function') throw new Error('Audit viewer router requires authentication');
  if (!['organization', 'platform'].includes(scope)) throw new Error('Audit viewer router requires an explicit scope');

  const controller = createAuditViewerController({ auditQueryService, now });
  const router = express.Router();

  if (scope === 'platform') {
    router.get('/audit-logs', authenticateMiddleware, requireRole('platform_admin'), controller.listPlatform);
  } else {
    router.get('/:orgId/audit-logs', authenticateMiddleware, controller.listOrganization);
  }

  return router;
}
