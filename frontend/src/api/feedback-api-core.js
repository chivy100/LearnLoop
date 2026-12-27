import { listOf } from './list-response.js';
function dataOf(response) { return response.data.data; }

export function createFeedbackApi(apiClient) {
  if (!apiClient || typeof apiClient.get !== 'function' || typeof apiClient.post !== 'function' || typeof apiClient.patch !== 'function') throw new TypeError('Feedback API requires the shared API client');
  return Object.freeze({
    submit: (orgId, payload) => apiClient.post(`/orgs/${encodeURIComponent(orgId)}/feedback`, payload).then(dataOf),
    listHandlerCases: (orgId, { cursor = null, limit = 25, params = null } = {}) => apiClient.get(`/orgs/${encodeURIComponent(orgId)}/support-cases`, { params: params ?? { ...(cursor ? { cursor } : {}), limit } }).then((response) => ({ items: response.data.data, pagination: response.data.pagination })),
    getHandlerCase: (orgId, caseRef) => apiClient.get(`/orgs/${encodeURIComponent(orgId)}/support-cases/${encodeURIComponent(caseRef)}`).then(dataOf),
    transition: (orgId, caseRef, nextStatus, reason, internalNote) => apiClient.post(`/orgs/${encodeURIComponent(orgId)}/support-cases/${encodeURIComponent(caseRef)}/transition`, { nextStatus, ...(reason ? { reason } : {}), ...(internalNote ? { internalNote } : {}) }).then(dataOf),
    assign: (orgId, caseRef, payload = {}) => apiClient.patch(`/orgs/${encodeURIComponent(orgId)}/support-cases/${encodeURIComponent(caseRef)}/assign`, payload).then(dataOf),
    respond: (orgId, caseRef, body, internalNote) => apiClient.post(`/orgs/${encodeURIComponent(orgId)}/support-cases/${encodeURIComponent(caseRef)}/responses`, { body, ...(internalNote ? { internalNote } : {}) }).then(dataOf),
    requestIdentity: (orgId, caseRef, reason) => apiClient.post(`/orgs/${encodeURIComponent(orgId)}/support-cases/${encodeURIComponent(caseRef)}/identity-requests`, { reason }).then(dataOf),
    listSenderCases: ({ params } = {}) => apiClient.get('/me/feedback-cases', { params }).then(listOf),
    markSeen: (caseRefs) => apiClient.post('/me/feedback-cases/seen', { caseRefs }).then(dataOf),
    verifyOrClose: (caseRef, payload) => apiClient.post(`/me/feedback-cases/${encodeURIComponent(caseRef)}/verify-rate`, payload).then(dataOf),
  });
}
