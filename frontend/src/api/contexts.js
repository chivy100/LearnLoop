import { apiClient } from './client.js';

export async function getMyContexts({ signal } = {}) {
  const response = await apiClient.get('/me/contexts', { signal });
  return response.data.data;
}

export async function markRolesSeen(seenUntil) {
  const response = await apiClient.post('/me/contexts/roles-seen', { seenUntil });
  return response.data.data;
}

export function organizationResourcePath(organizationPublicId, resourcePath) {
  if (typeof organizationPublicId !== 'string' || organizationPublicId.length === 0) {
    throw new TypeError('An organization identifier returned by the API is required');
  }
  const suffix = String(resourcePath || '').replace(/^\/+/, '');
  return `/orgs/${encodeURIComponent(organizationPublicId)}/${suffix}`;
}
