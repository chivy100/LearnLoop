import { sendSuccess } from '../../http/error-handler.js';
import { createDisconnectAbortController } from '../../http/middleware/disconnect-abort.js';
import { extractAiMeta } from '../ai-governance-gateway/ai-adapter-errors.js';

export function createTaxonomyController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Taxonomy controller requires service');
  const send = (res, data, statusCode = 200) => sendSuccess(res, { statusCode, data, requestId: res.req?.requestId, now });
  return Object.freeze({
    async publicList(_req, res) { return send(res, await service.publicList()); },
    async adminList(req, res) { return send(res, await service.adminList({ authContext: req.auth, query: req.query })); },
    async createProposal(req, res) { return send(res, await service.createProposal({ authContext: req.auth, payload: req.body, requestId: req.requestId }), 201); },
    async suggestProposals(req, res) {
      const { signal, cleanup } = createDisconnectAbortController(res);
      try {
        const result = await service.suggestTaxonomyProposals({
          authContext: req.auth,
          requestId: req.requestId,
          payload: req.body,
          signal,
        });
        const aiMeta = extractAiMeta(result);
        if (res.writableEnded || res.destroyed) return undefined;
        return sendSuccess(res, {
          statusCode: 200,
          data: result,
          meta: aiMeta ? { ai: aiMeta } : undefined,
          requestId: res.req?.requestId ?? req.requestId,
          now,
        });
      } finally {
        cleanup();
      }
    },
    async listProposals(req, res) { return send(res, await service.listProposals({ authContext: req.auth, query: req.query })); },
    async reviewProposal(req, res) { return send(res, await service.reviewProposal({ authContext: req.auth, proposalId: req.params.id, payload: req.body, requestId: req.requestId })); },
    async withdrawProposal(req, res) { return send(res, await service.withdrawProposal({ authContext: req.auth, proposalId: req.params.id, requestId: req.requestId })); },
  });
}
