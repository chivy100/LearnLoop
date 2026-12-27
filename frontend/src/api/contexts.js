import { apiClient } from './client.js';

export async function getMyContexts({ signal, background = false } = {}) {
  const response = await apiClient.get('/me/contexts', { signal, background });
  return response.data.data;
}

export function organizationResourcePath(organizationPublicId, resourcePath) {
  if (typeof organizationPublicId !== 'string' || organizationPublicId.length === 0) {
    throw new TypeError('An organization identifier returned by the API is required');
  }
  const suffix = String(resourcePath || '').replace(/^\/+/, '');
  return `/orgs/${encodeURIComponent(organizationPublicId)}/${suffix}`;
}
