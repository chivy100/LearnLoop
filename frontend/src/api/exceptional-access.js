import { apiClient } from './client.js';

function dataOf(response) {
  return response.data.data;
}

export function createExceptionalAccessApi(client) {
  if (!client || typeof client.post !== 'function' || typeof client.get !== 'function') {
    throw new TypeError('Exceptional access API requires the shared API client');
  }
  return Object.freeze({
    accessIdentity: (caseRef, body) =>
      client
        .post(`/admin/support/cases/${encodeURIComponent(caseRef)}/exceptional-access`, body)
        .then(dataOf),
    listRequests: ({ signal } = {}) => client.get('/admin/support/identity-requests', { signal }).then(dataOf),
    declineRequest: (requestId, reason) =>
      client
        .post(`/admin/support/identity-requests/${encodeURIComponent(requestId)}/decline`, { reason })
        .then(dataOf),
  });
}

export const exceptionalAccessApi = createExceptionalAccessApi(apiClient);
