import { apiClient } from './client.js';
import { createCommunityApi } from './community-core.js';

export { createCommunityApi };
export const communityApi = createCommunityApi(apiClient);
