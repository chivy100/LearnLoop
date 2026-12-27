import { apiClient } from './client.js';

// People of one organization that may be picked: instructors and mentors by default, or proposal owners.
export async function listRecipients(orgId, q, { signal, purpose, cohortId } = {}) {
  const response = await apiClient.get(`/orgs/${encodeURIComponent(orgId)}/recipients`, { params: { ...(q ? { q } : {}), ...(purpose ? { purpose } : {}), ...(cohortId ? { cohortId } : {}) }, signal });
  return response.data.data;
}
