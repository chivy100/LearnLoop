import { AppError } from '../../shared/errors/app-error.js';
import { sendSuccess } from '../../http/error-handler.js';

export function createMarketImportBatchController({ service, now = () => new Date() } = {}) {
  if (!service) throw new Error('Market import batch controller requires service');
  return Object.freeze({
    async create(req, res) {
      const result = await service.create({
        authContext: req.auth,
        payload: req.body,
        idempotencyKey: req.get('Idempotency-Key'),
      });
      return sendSuccess(res, {
        statusCode: result.replayed ? 200 : 201,
        data: { id: result.batchId, status: result.status },
        requestId: req.requestId,
        now,
      });
    },
    async preview(req, res) {
      const result = await service.preview({
        authContext: req.auth,
        batchId: req.params.batchId,
        idempotencyKey: req.get('Idempotency-Key'),
        csvImport: req.csvImport,
      });
      return sendSuccess(res, {
        data: result,
        requestId: req.requestId,
        now,
      });
    },
    async cancel(req, res) {
      const result = await service.cancel({
        authContext: req.auth,
        batchId: req.params.batchId,
        idempotencyKey: req.get('Idempotency-Key'),
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        data: {
          id: result.batchId,
          status: result.status,
          replayed: result.replayed,
          ...(result.committedRowCount !== undefined ? { committedRowCount: result.committedRowCount } : {}),
          ...(result.duplicateRowCount !== undefined ? { duplicateRowCount: result.duplicateRowCount } : {}),
        },
        requestId: req.requestId,
        now,
      });
    },
    async confirm(req, res) {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.getPrototypeOf(req.body) !== Object.prototype || Object.keys(req.body).join(',') !== 'sourceKind'
        || !['real', 'synthetic'].includes(req.body.sourceKind)) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Confirm request body must contain only sourceKind: real or synthetic' });
      }
      const result = await service.confirm({
        sourceKind: req.body.sourceKind,
        authContext: req.auth,
        batchId: req.params.batchId,
        idempotencyKey: req.get('Idempotency-Key'),
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        data: {
          id: result.batchId,
          status: result.status,
          replayed: result.replayed,
          ...(result.committedRowCount !== undefined ? { committedRowCount: result.committedRowCount } : {}),
          ...(result.duplicateRowCount !== undefined ? { duplicateRowCount: result.duplicateRowCount } : {}),
          ...(result.reportCreated !== undefined ? { reportCreated: result.reportCreated } : {}),
        },
        requestId: req.requestId,
        now,
      });
    },
  });
}
