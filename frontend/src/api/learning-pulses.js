import { apiClient } from './client.js';
import { createLearningPulseApi } from './learning-pulse-api-core.js';

export const learningPulseApi = createLearningPulseApi(apiClient);
