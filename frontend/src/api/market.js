import { listOf } from './list-response.js';
import { apiClient } from './client.js';

const dataOf = (response) => response.data.data;
export const marketApi = Object.freeze({
  taxonomy: async ({ includeDeprecated = false, signal } = {}) => dataOf(await apiClient.get('/market/taxonomy', { params: { includeDeprecated: String(includeDeprecated) }, signal })),
  createRole: async (payload) => dataOf(await apiClient.post('/market/taxonomy/admin/roles', payload)),
  updateRole: async (id, payload) => dataOf(await apiClient.patch(`/market/taxonomy/admin/roles/${encodeURIComponent(id)}`, payload)),
  createSkill: async (payload) => dataOf(await apiClient.post('/market/taxonomy/admin/skills', payload)),
  updateSkill: async (id, payload) => dataOf(await apiClient.patch(`/market/taxonomy/admin/skills/${encodeURIComponent(id)}`, payload)),
  addAlias: async (payload) => dataOf(await apiClient.post('/market/taxonomy/admin/aliases', payload)),
  deleteAlias: async (id) => dataOf(await apiClient.delete(`/market/taxonomy/admin/aliases/${encodeURIComponent(id)}`)),
  addRequirement: async (payload) => dataOf(await apiClient.post('/market/taxonomy/admin/requirements', payload)),
  deleteRequirement: async (payload) => dataOf(await apiClient.delete('/market/taxonomy/admin/requirements', { data: payload })),
  deprecateTerm: async (kind, id, replacementId = null) => dataOf(await apiClient.post(`/market/taxonomy/admin/${kind}/${encodeURIComponent(id)}/deprecate`, { replacementId })),
  pendingTaxonomyProposals: async ({ params } = {}) => listOf(await apiClient.get('/admin/market/taxonomy/proposals', { params })),
  createTaxonomyProposal: async (payload) => dataOf(await apiClient.post('/admin/market/taxonomy/proposals', payload)),
  suggestTaxonomyProposals: async (terms, { signal } = {}) => {
    const response = await apiClient.post('/admin/market/taxonomy/proposals/ai-suggest', { terms }, { signal });
    const data = response.data.data;
    const aiMeta = response.data?.meta?.ai ?? null;
    return data && typeof data === 'object' ? { ...data, aiMeta } : data;
  },
  reviewTaxonomyProposal: async (id, payload) => dataOf(await apiClient.post(`/admin/market/taxonomy/proposals/${encodeURIComponent(id)}/review`, payload)),
  searchJobs: async ({ signal, ...params } = {}) => {
    const response = await apiClient.get('/market/jobs', { params, signal });
    return { items: response.data.data, nextCursor: response.data.pagination?.nextCursor ?? null };
  },
  getJob: async (id, { signal } = {}) => dataOf(await apiClient.get(`/market/jobs/${encodeURIComponent(id)}`, { signal })),
  reports: async ({ signal, limit = 10, params } = {}) => listOf(await apiClient.get('/market/reports', { params: params ?? { limit }, signal })),
  interpretReport: async (id, { signal } = {}) => {
    const response = await apiClient.post(`/market/reports/${encodeURIComponent(id)}/interpret`, undefined, { signal });
    const data = response.data.data;
    const aiMeta = response.data?.meta?.ai ?? null;
    return data && typeof data === 'object' ? { ...data, aiMeta } : data;
  },
  watchlists: async ({ signal, params } = {}) => listOf(await apiClient.get('/me/market/watchlists', { signal, params })),
  createWatchlist: async (payload) => dataOf(await apiClient.post('/me/market/watchlists', payload)),
  getWatchlist: async (id, { signal } = {}) => dataOf(await apiClient.get(`/me/market/watchlists/${encodeURIComponent(id)}`, { signal })),
  deleteWatchlist: async (id) => dataOf(await apiClient.delete(`/me/market/watchlists/${encodeURIComponent(id)}`)),
  updateWatchlist: async (id, payload) => dataOf(await apiClient.patch(`/me/market/watchlists/${encodeURIComponent(id)}`, payload)),
  addWatchlistItem: async (id, payload) => dataOf(await apiClient.post(`/me/market/watchlists/${encodeURIComponent(id)}/items`, payload)),
  removeWatchlistItem: async (id, itemId) => dataOf(await apiClient.delete(`/me/market/watchlists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`)),
});
