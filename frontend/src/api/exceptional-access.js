import { apiClient } from './client.js';

function dataOf(response) {
  return response.data.data;
}

export function createExceptionalAccessApi(client) {
  if (!client || typeof client.post !== 'function' || typeof client.patch !== 'function') {
    throw new TypeError('Exceptional access API requires the shared API client');
  }
  return Object.freeze({
    accessIdentity: (caseRef, body) =>
      client
        .post(`/admin/support/cases/${encodeURIComponent(caseRef)}/exceptional-access`, body)
        .then(dataOf),
    narrowAudience: (caseRef, body) =>
      client
        .patch(`/admin/support/cases/${encodeURIComponent(caseRef)}/audience`, body)
        .then(dataOf),
  });
}

export const exceptionalAccessApi = createExceptionalAccessApi(apiClient);
