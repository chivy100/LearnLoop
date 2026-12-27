import { listOf } from './list-response.js';
import { apiClient } from './client.js';

const dataOf = (response) => response.data.data;
export const marketApi = Object.freeze({
  taxonomy: async ({ includeDeprecated = false, signal } = {}) => dataOf(await apiClient.get('/market/taxonomy', { params: { includeDeprecated: String(includeDeprecated) }, signal })),
  taxonomyAdmin: async () => dataOf(await apiClient.get('/market/taxonomy/admin', { params: { includeDeprecated: 'true' } })),
  taxonomyProposals: async ({ view = 'pending', params } = {}) => listOf(await apiClient.get('/admin/market/taxonomy/proposals', { params: { ...params, view } })),
  createTaxonomyProposal: async (payload) => dataOf(await apiClient.post('/admin/market/taxonomy/proposals', payload)),
  suggestTaxonomyProposals: async (terms, { signal } = {}) => {
    const response = await apiClient.post('/admin/market/taxonomy/proposals/ai-suggest', { terms }, { signal });
    const data = response.data.data;
    const aiMeta = response.data?.meta?.ai ?? null;
    return data && typeof data === 'object' ? { ...data, aiMeta } : data;
  },
  reviewTaxonomyProposal: async (id, payload) => dataOf(await apiClient.post(`/admin/market/taxonomy/proposals/${encodeURIComponent(id)}/review`, payload)),
  withdrawTaxonomyProposal: async (id) => dataOf(await apiClient.post(`/admin/market/taxonomy/proposals/${encodeURIComponent(id)}/withdraw`, {})),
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
