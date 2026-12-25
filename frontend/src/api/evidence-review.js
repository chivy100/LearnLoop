import { apiClient } from './client.js';
import { createEvidenceReviewApi } from './evidence-review-core.js';

export { createEvidenceReviewApi };
export const evidenceReviewApi = createEvidenceReviewApi(apiClient);
