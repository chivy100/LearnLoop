import { sendSuccess } from '../../http/error-handler.js';
import {
  parseOnboardingContextQuery,
  parseOnboardingScopeQuery,
} from './onboarding.schemas.js';

export function createOnboardingController({ onboardingService, now = () => new Date() } = {}) {
  return Object.freeze({
    async getActive(req, res) {
      const scope = parseOnboardingScopeQuery(req.query);
      const data = await onboardingService.active({
        authContext: req.auth,
        organizationPublicId: scope.organizationPublicId,
        contextType: scope.contextType,
        groupPublicId: scope.groupPublicId,
        requestedRole: scope.requestedRole,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    },

    async updateProgress(req, res) {
      const scope = parseOnboardingScopeQuery(req.query);
      const data = await onboardingService.updateProgress({
        authContext: req.auth,
        organizationPublicId: scope.organizationPublicId,
        contextType: scope.contextType,
        groupPublicId: scope.groupPublicId,
        requestedRole: scope.requestedRole,
        payload: req.body,
      });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    },
  });
}

export function createContextualDismissalController({ contextualDismissalService, now = () => new Date() } = {}) {
  return Object.freeze({
    async dismiss(req, res) {
      const organizationPublicId = parseOnboardingContextQuery(req.query.orgId);
      const data = typeof contextualDismissalService.dismissContextualHint === 'function'
        ? await contextualDismissalService.dismissContextualHint({
            authContext: req.auth,
            organizationPublicId,
            payload: req.body,
          })
        : await contextualDismissalService.dismiss({
            authContext: req.auth,
            payload: req.body,
          });
      return sendSuccess(res, { statusCode: 200, data, requestId: req.requestId, now });
    },
  });
}
