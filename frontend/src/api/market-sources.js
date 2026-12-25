import { apiClient } from './client.js';
export { allowedMarketSourceTransitions, emptyMarketSourceForm, isMarketSourceVettingComplete, MARKET_SOURCE_CRITERIA, validateMarketSourceForm } from './market-source-model.js';

const BASE_PATH = '/admin/market/data-sources';

function dataOf(response) {
  return response.data.data;
}

export const marketSourcesApi = Object.freeze({
  async list({ status, after, limit = 20, signal, params } = {}) {
    const response = await apiClient.get(BASE_PATH, {
      params: { ...(status ? { status } : {}), ...(params ?? { ...(after ? { after } : {}), limit }) },
      signal,
    });
    return { items: response.data.data, nextAfter: response.data.pagination?.nextAfter ?? null, pagination: response.data.pagination ?? null };
  },
  async get(sourceId, { signal } = {}) {
    return dataOf(await apiClient.get(`${BASE_PATH}/${encodeURIComponent(sourceId)}`, { signal }));
  },
  async create(payload) {
    return dataOf(await apiClient.post(BASE_PATH, payload));
  },
  async update(sourceId, payload) {
    return dataOf(await apiClient.patch(`${BASE_PATH}/${encodeURIComponent(sourceId)}`, payload));
  },
  async transition(sourceId, status) {
    return dataOf(await apiClient.patch(`${BASE_PATH}/${encodeURIComponent(sourceId)}`, { status }));
  },
});
