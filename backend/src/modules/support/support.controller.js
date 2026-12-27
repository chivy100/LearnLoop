import { sendSuccess } from '../../http/error-handler.js';
import { AppError } from '../../shared/errors/app-error.js';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
export const CASE_REF_PATTERN = /^[0-9a-f-]{36}$/iu;

function notFound(message) {
  return new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message });
}

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isCaseRef(value) {
  return typeof value === 'string' && CASE_REF_PATTERN.test(value);
}

export function createLearningPulseController({ learningPulseService, now = () => new Date() } = {}) {
  return Object.freeze({
    async listPersonal(req, res) {
      const result = await learningPulseService.list({ authContext: req.auth, query: req.query });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async createPersonal(req, res) {
      const result = await learningPulseService.create({ authContext: req.auth, input: req.body });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async listOrg(req, res) {
      if (!isUuid(req.params.orgId)) throw notFound('Organization resource not found');
      const result = await learningPulseService.list({ authContext: req.auth, organizationPublicId: req.params.orgId, query: req.query });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },

    async createOrg(req, res) {
      const result = await learningPulseService.create({ authContext: req.auth, organizationPublicId: req.params.orgId, input: req.body });
      return sendSuccess(res, { statusCode: result.statusCode, data: result.data, requestId: req.requestId, now });
    },
  });
}

export function createOrgFeedbackController({ feedbackService, now = () => new Date() } = {}) {
  return Object.freeze({
    async submit(req, res) {
      const result = await feedbackService.submit({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        payload: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },
  });
}

export function createSupportCasesController({ handlerService, senderService, now = () => new Date() } = {}) {
  const send = (res, req, result) => sendSuccess(res, {
    statusCode: result.statusCode,
    data: result.data,
    pagination: result.pagination,
    requestId: req.requestId,
    now,
  });

  return Object.freeze({
    async listSenderCases(req, res) {
      return send(res, req, await senderService.list({ authContext: req.auth, requestId: req.requestId, query: req.query }));
    },

    async markSenderCasesSeen(req, res) {
      return send(res, req, await senderService.markSeen({ authContext: req.auth, caseRefs: req.body.caseRefs }));
    },

    async verifyOrCloseSenderCase(req, res) {
      const { action, rating, reason, message } = req.body || {};
      return send(res, req, await senderService.verifyOrClose({
        authContext: req.auth,
        caseRef: req.params.caseRef,
        action,
        rating,
        reason,
        message,
        requestId: req.requestId,
      }));
    },

    async listLearningCohorts(req, res) {
      res.set('Cache-Control', 'no-store');
      return send(res, req, await senderService.listCohorts({ authContext: req.auth }));
    },

    async requestCaseIdentity(req, res) {
      return send(res, req, await handlerService.requestIdentity({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        caseRef: req.params.caseRef,
        reason: req.body?.reason,
        requestId: req.requestId,
      }));
    },

    async listHandlerCases(req, res) {
      if (!isUuid(req.params.orgId)) throw notFound('Organization resource not found');
      const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (req.query.cursor !== undefined && !isCaseRef(req.query.cursor))) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Invalid support queue page request' });
      }
      return send(res, req, await handlerService.list({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        requestId: req.requestId,
        cursor: req.query.cursor ?? null,
        limit,
        query: req.query,
      }));
    },

    async getHandlerCaseDetail(req, res) {
      if (!isUuid(req.params.orgId) || !isCaseRef(req.params.caseRef)) throw notFound('Support case not found');
      return send(res, req, await handlerService.detail({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        caseRef: req.params.caseRef,
        requestId: req.requestId,
      }));
    },

    async assignHandlerCase(req, res) {
      const { assigneePublicId, reason } = req.body || {};
      if (assigneePublicId !== undefined && assigneePublicId !== null && assigneePublicId !== '') {
        return send(res, req, await handlerService.assignHandler({
          authContext: req.auth,
          organizationPublicId: req.params.orgId,
          caseRef: req.params.caseRef,
          assigneePublicId,
          reason,
          requestId: req.requestId,
        }));
      }
      return send(res, req, await handlerService.transition({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        caseRef: req.params.caseRef,
        nextStatus: 'assigned',
        requestId: req.requestId,
      }));
    },

    async transitionHandlerCase(req, res) {
      return send(res, req, await handlerService.transition({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        caseRef: req.params.caseRef,
        nextStatus: req.body?.nextStatus,
        reason: req.body?.reason,
        internalNote: req.body?.internalNote,
        requestId: req.requestId,
      }));
    },

    async respondHandlerCase(req, res) {
      return send(res, req, await handlerService.respond({
        authContext: req.auth,
        organizationPublicId: req.params.orgId,
        caseRef: req.params.caseRef,
        body: req.body?.body,
        internalNote: req.body?.internalNote,
        requestId: req.requestId,
      }));
    },
  });
}

export function createRecipientLookupController({ recipientService, now = () => new Date() } = {}) {
  return Object.freeze({
    async list(req, res) {
      if (!isUuid(req.params.orgId)) throw notFound('Organization resource not found');
      const data = await recipientService.list({ authContext: req.auth, organizationPublicId: req.params.orgId, query: req.query });
      res.set('Cache-Control', 'no-store');
      return sendSuccess(res, { data, requestId: req.requestId, now });
    },
  });
}

export function createExceptionalAccessController({ exceptionalAccessService, now = () => new Date() } = {}) {
  return Object.freeze({
    async accessIdentity(req, res) {
      const result = await exceptionalAccessService.accessIdentity({
        authContext: req.auth,
        caseRef: req.params?.caseRef,
        body: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, {
        statusCode: result.statusCode,
        data: result.data,
        requestId: req.requestId,
        now,
      });
    },

    async listIdentityRequests(req, res) {
      const result = await exceptionalAccessService.listRequests({ authContext: req.auth });
      res.set('Cache-Control', 'no-store');
      return sendSuccess(res, { data: result.data, requestId: req.requestId, now });
    },

    async declineIdentityRequest(req, res) {
      const result = await exceptionalAccessService.declineRequest({
        authContext: req.auth,
        identityRequestId: req.params?.requestId,
        body: req.body,
        requestId: req.requestId,
      });
      return sendSuccess(res, { data: result.data, requestId: req.requestId, now });
    },
  });
}
