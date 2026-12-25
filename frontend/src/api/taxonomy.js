import { apiClient } from './client.js';
import { validatePublicTaxonomy } from './taxonomy-contract.js';

function unwrap(response) { return response?.data?.data ?? response?.data ?? null; }

export async function getCanonicalRoles() {
  return validatePublicTaxonomy(unwrap(await apiClient.get('/market/taxonomy')));
}

export async function getCanonicalSkills() {
  const payload = unwrap(await apiClient.get('/market/taxonomy'));
  validatePublicTaxonomy(payload);
  return payload.skills.filter((skill) => skill?.status === 'active');
}
