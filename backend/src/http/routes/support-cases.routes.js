import express from 'express';
import { AppError, jsonParseErrorMapper, requireJsonContentType, sendSuccess } from '../error-envelope.js';
import { DEC_G5_03_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { validate } from '../middleware/validate.js';
import { supportCaseRequests } from '../../modules/support/support-case.requests.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CASE_REF = /^[0-9a-f-]{36}$/iu;

export function createSupportCasesRouter({ handlerService, senderService, authenticateMiddleware, jsonBodyLimit = DEC_G5_03_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!handlerService || !senderService || typeof authenticateMiddleware !== 'function') throw new Error('Support case services and authentication are required');
  const router = express.Router();
  const send = (res, req, result) => sendSuccess(res, { statusCode: result.statusCode, data: result.data, pagination: result.pagination, requestId: req.requestId, now });
  const bodyParser = [requireJsonContentType, express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper];

  const notFound = (message) => new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message });
  const caseRoute = (req, _res, next) => (!UUID.test(req.params.orgId) || !CASE_REF.test(req.params.caseRef) ? next(notFound('Support case not found')) : next());
  const ownCaseRef = (req, _res, next) => (CASE_REF.test(req.params.caseRef) ? next() : next(new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid case reference' })));

  router.get('/me/feedback-cases', authenticateMiddleware, async (req, res) => send(res, req, await senderService.list({ authContext: req.auth, requestId: req.requestId, query: req.query })));
  router.post('/me/feedback-cases/:caseRef/verify-rate', authenticateMiddleware, ...bodyParser, ownCaseRef, validate({ body: supportCaseRequests.verifyOrClose }), async (req, res) => {
    const { action, rating, reason } = req.body || {};
    send(res, req, await senderService.verifyOrClose({ authContext: req.auth, caseRef: req.params.caseRef, action, rating, reason, requestId: req.requestId }));
  });
  router.get('/orgs/:orgId/support-cases', authenticateMiddleware, async (req, res) => {
    if (!UUID.test(req.params.orgId)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Organization resource not found' });
    const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (req.query.cursor !== undefined && !CASE_REF.test(req.query.cursor))) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid support queue page request' });
    send(res, req, await handlerService.list({ authContext: req.auth, organizationPublicId: req.params.orgId, requestId: req.requestId, cursor: req.query.cursor ?? null, limit, query: req.query }));
  });
  router.get('/orgs/:orgId/support-cases/:caseRef', authenticateMiddleware, async (req, res) => {
    if (!UUID.test(req.params.orgId) || !CASE_REF.test(req.params.caseRef)) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Support case not found' });
    send(res, req, await handlerService.detail({ authContext: req.auth, organizationPublicId: req.params.orgId, caseRef: req.params.caseRef, requestId: req.requestId }));
  });
  router.patch('/orgs/:orgId/support-cases/:caseRef/assign', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.assign }), async (req, res) => {
    send(res, req, await handlerService.transition({ authContext: req.auth, organizationPublicId: req.params.orgId, caseRef: req.params.caseRef, nextStatus: 'assigned', requestId: req.requestId }));
  });
  router.post('/orgs/:orgId/support-cases/:caseRef/transition', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.transition }), async (req, res) => {
    send(res, req, await handlerService.transition({ authContext: req.auth, organizationPublicId: req.params.orgId, caseRef: req.params.caseRef, nextStatus: req.body?.nextStatus, reason: req.body?.reason, requestId: req.requestId }));
  });
  router.post('/orgs/:orgId/support-cases/:caseRef/responses', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.response }), async (req, res) => {
    send(res, req, await handlerService.respond({ authContext: req.auth, organizationPublicId: req.params.orgId, caseRef: req.params.caseRef, body: req.body?.body, requestId: req.requestId }));
  });
  return router;
}
