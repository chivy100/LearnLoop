import express from 'express';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { validate } from '../../http/middleware/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import { supportCaseRequests } from './support-case.schemas.js';
import { CASE_REF_PATTERN, createSupportCasesController, UUID_PATTERN } from './support.controller.js';

export function createSupportCasesRouter({ handlerService, senderService, authenticateMiddleware, jsonBodyLimit = DEFAULT_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!handlerService || !senderService || typeof authenticateMiddleware !== 'function') throw new Error('Support case services and authentication are required');
  const router = express.Router();
  const controller = createSupportCasesController({ handlerService, senderService, now });
  const bodyParser = [requireJsonContentType, express.json({ limit: jsonBodyLimit, strict: true }), jsonParseErrorMapper];

  const notFound = (message) => new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message });
  const caseRoute = (req, _res, next) => (!UUID_PATTERN.test(req.params.orgId) || !CASE_REF_PATTERN.test(req.params.caseRef) ? next(notFound('Support case not found')) : next());
  const ownCaseRef = (req, _res, next) => (CASE_REF_PATTERN.test(req.params.caseRef) ? next() : next(new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid case reference' })));

  router.get('/me/learning-cohorts', authenticateMiddleware, controller.listLearningCohorts);
  router.get('/me/feedback-cases', authenticateMiddleware, controller.listSenderCases);
  router.post('/me/feedback-cases/seen', authenticateMiddleware, ...bodyParser, validate({ body: supportCaseRequests.seen }), controller.markSenderCasesSeen);
  router.post('/me/feedback-cases/:caseRef/verify-rate', authenticateMiddleware, ...bodyParser, ownCaseRef, validate({ body: supportCaseRequests.verifyOrClose }), controller.verifyOrCloseSenderCase);
  router.get('/orgs/:orgId/support-cases', authenticateMiddleware, controller.listHandlerCases);
  router.get('/orgs/:orgId/support-cases/:caseRef', authenticateMiddleware, controller.getHandlerCaseDetail);
  router.patch('/orgs/:orgId/support-cases/:caseRef/assign', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.assign }), controller.assignHandlerCase);
  router.post('/orgs/:orgId/support-cases/:caseRef/transition', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.transition }), controller.transitionHandlerCase);
  router.post('/orgs/:orgId/support-cases/:caseRef/responses', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.response }), controller.respondHandlerCase);
  router.post('/orgs/:orgId/support-cases/:caseRef/identity-requests', authenticateMiddleware, ...bodyParser, caseRoute, validate({ body: supportCaseRequests.identityRequest }), controller.requestCaseIdentity);
  return router;
}
