import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../http/error-handler.js';

export function createMarketSourceController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Market source controller requires service');
  return Object.freeze({
    async list(req, res) {
      const result = await service.list({ authContext: req.auth, query: req.query, requestId: req.requestId });
      return sendSuccess(res, { data: result.data, pagination: result.offsetPagination ?? { nextAfter: result.nextAfter }, requestId: req.requestId, now });
    },
    async get(req, res) {
      const data = await service.get({ authContext: req.auth, sourceId: req.params.sourceId });
      return sendSuccess(res, { data, requestId: req.requestId, now });
    },
    async create(req, res) {
      const data = await service.create({ authContext: req.auth, payload: req.body, requestId: req.requestId });
      return sendSuccess(res, { statusCode: 201, data, requestId: req.requestId, now });
    },
    async patch(req, res) {
      const { status, ...metadata } = req.body ?? {};
      const hasStatus = Object.hasOwn(req.body ?? {}, 'status');
      const hasMetadata = Object.keys(metadata).length > 0;
      if (hasStatus && hasMetadata) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Update source metadata and status in separate requests' });
      }
      const data = hasStatus
        ? await service.transition({ authContext: req.auth, sourceId: req.params.sourceId, status, requestId: req.requestId })
        : await service.update({ authContext: req.auth, sourceId: req.params.sourceId, payload: req.body, requestId: req.requestId });
      return sendSuccess(res, { data, requestId: req.requestId, now });
    },
  });
}
