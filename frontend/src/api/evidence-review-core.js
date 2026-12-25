import { listOf } from './list-response.js';
const unwrap = (response) => response?.data?.data ?? response?.data ?? [];

export function createEvidenceReviewApi(client) {
  if (!client || typeof client.get !== 'function' || typeof client.post !== 'function') {
    throw new TypeError('createEvidenceReviewApi requires a shared API client');
  }
  return Object.freeze({
    listEvidenceReviews: async (orgId, { signal, params } = {}) =>
      listOf(await client.get(`/orgs/${encodeURIComponent(orgId)}/evidence-reviews`, { signal, params })),
    decideEvidenceReview: async (orgId, evidenceId, payload) =>
      unwrap(await client.post(
        `/orgs/${encodeURIComponent(orgId)}/evidence-reviews/${encodeURIComponent(evidenceId)}/decision`,
        payload,
      )),
  });
}
