import { sendSuccess } from '../../http/error-handler.js';

export function createWatchlistsController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Watchlists controller requires service');
  const send = (res, data, statusCode = 200, requestId) => sendSuccess(res, { statusCode, data, requestId, now });
  return Object.freeze({
    async list(req, res) { return send(res, await service.list({ authContext: req.auth, query: req.query }), 200, req.requestId); },
    async create(req, res) { return send(res, await service.create({ authContext: req.auth, payload: req.body }), 201, req.requestId); },
    async get(req, res) { return send(res, await service.get({ authContext: req.auth, watchlistId: req.params.watchlistId }), 200, req.requestId); },
    async update(req, res) { return send(res, await service.update({ authContext: req.auth, watchlistId: req.params.watchlistId, payload: req.body }), 200, req.requestId); },
    async delete(req, res) { return send(res, await service.delete({ authContext: req.auth, watchlistId: req.params.watchlistId }), 200, req.requestId); },
    async addItem(req, res) { return send(res, await service.addItem({ authContext: req.auth, watchlistId: req.params.watchlistId, payload: req.body }), 201, req.requestId); },
    async removeItem(req, res) { return send(res, await service.removeItem({ authContext: req.auth, watchlistId: req.params.watchlistId, itemId: req.params.itemId }), 200, req.requestId); },
  });
}
