import { apiClient } from './client.js';
export { buildSkillEvidencePayload } from './skill-evidence-model.js';
import { submitSkillEvidence } from './skill-evidence-client.js';
export { submitSkillEvidence } from './skill-evidence-client.js';

export const skillEvidenceApi = Object.freeze({
  submit: (userSkillId, payload) => submitSkillEvidence(apiClient, userSkillId, payload),
});
