import { apiClient } from './client.js';
import { createFeedbackApi } from './feedback-api-core.js';

export const feedbackApi = createFeedbackApi(apiClient);
