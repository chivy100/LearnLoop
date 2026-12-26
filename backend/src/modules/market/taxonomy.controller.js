import { sendSuccess } from '../../http/error-handler.js';
import { createDisconnectAbortController } from '../../http/middleware/disconnect-abort.js';
import { extractAiMeta } from '../ai-governance-gateway/ai-adapter-errors.js';

export function createTaxonomyController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Taxonomy controller requires service');
  const send = (res, data, statusCode = 200) => sendSuccess(res, { statusCode, data, requestId: res.req?.requestId, now });
  return Object.freeze({
    async publicList(_req, res) { return send(res, await service.publicList()); },
    async adminList(req, res) { return send(res, await service.adminList({ authContext: req.auth, query: req.query })); },
    async createRole(req, res) { return send(res, await service.createRole({ authContext: req.auth, payload: req.body, requestId: req.requestId }), 201); },
    async createSkill(req, res) { return send(res, await service.createSkill({ authContext: req.auth, payload: req.body, requestId: req.requestId }), 201); },
    async updateRole(req, res) { return send(res, await service.updateRole({ authContext: req.auth, id: req.params.id, payload: req.body, requestId: req.requestId })); },
    async updateSkill(req, res) { return send(res, await service.updateSkill({ authContext: req.auth, id: req.params.id, payload: req.body, requestId: req.requestId })); },
    async addAlias(req, res) { return send(res, await service.addAlias({ authContext: req.auth, payload: req.body, requestId: req.requestId }), 201); },
    async addRequirement(req, res) { return send(res, await service.addRequirement({ authContext: req.auth, payload: req.body, requestId: req.requestId }), 201); },
    async removeAlias(req, res) { return send(res, await service.removeAlias({ authContext: req.auth, aliasId: req.params.id, requestId: req.requestId })); },
    async removeRequirement(req, res) { return send(res, await service.removeRequirement({ authContext: req.auth, payload: req.body, requestId: req.requestId })); },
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
    async pendingProposals(req, res) { return send(res, await service.pendingProposals({ authContext: req.auth, query: req.query })); },
    async reviewProposal(req, res) { return send(res, await service.reviewProposal({ authContext: req.auth, proposalId: req.params.id, payload: req.body, requestId: req.requestId })); },
    async deprecate(req, res) { return send(res, await service.deprecate({ authContext: req.auth, kind: req.params.kind, id: req.params.id, replacementId: req.body.replacementId ?? null, requestId: req.requestId })); },
  });
}
