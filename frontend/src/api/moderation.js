import { apiClient } from './client.js';
import { createModerationApi } from './moderation-core.js';

export { createModerationApi };
export const moderationApi = createModerationApi(apiClient);
