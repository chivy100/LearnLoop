import { sendSuccess } from '../../http/error-handler.js';
import { createDisconnectAbortController } from '../../http/middleware/disconnect-abort.js';
import { extractAiMeta } from '../ai-governance-gateway/ai-adapter-errors.js';

export function createPublicMarketController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Public market controller requires service');
  return Object.freeze({
    async search(req, res) { const result = await service.search(req.query); return sendSuccess(res, { data: result.items, pagination: { mode: 'cursor', limit: Number(req.query.limit) || 20, hasNext: Boolean(result.nextCursor), nextCursor: result.nextCursor }, requestId: req.requestId, now }); },
    async getJob(req, res) { return sendSuccess(res, { data: await service.getJob(req.params.jobId), requestId: req.requestId, now }); },
    async reports(req, res) { return sendSuccess(res, { data: await service.reports(req.query), requestId: req.requestId, now }); },
    async interpretReport(req, res) {
      const { signal, cleanup } = createDisconnectAbortController(res);
      try {
        const result = await service.interpretReport(req.params.reportId, {
          requestId: req.requestId,
          actorUserId: req.auth?.userId ?? null,
          signal,
        });
        const aiMeta = extractAiMeta(result?.interpretation);
        if (res.writableEnded || res.destroyed) return undefined;
        return sendSuccess(res, {
          data: result,
          meta: aiMeta ? { ai: aiMeta } : undefined,
          requestId: req.requestId,
          now,
        });
      } finally {
        cleanup();
      }
    },
  });
}
