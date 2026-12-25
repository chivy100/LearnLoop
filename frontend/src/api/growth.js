import { apiClient } from './client.js';
import { createGrowthApi } from './growth-core.js';

export { createGrowthApi };
export const growthApi = createGrowthApi(apiClient);
