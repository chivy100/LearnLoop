import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
export const jobsSearchSchema = z.object({
  q: z.string().trim().max(120).optional(),
  itDomain: z.enum(['SE', 'AI_DATA', 'CLOUD', 'CYBER_QA']).optional(),
  roleId: id.optional(),
  skillId: id.optional(),
  careerLevel: z.enum(['intern', 'fresher', 'junior', 'mid', 'senior', 'lead_other', 'unspecified']).optional(),
  geography: z.enum(['vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled']).optional(),
  datasetType: z.enum(['real', 'synthetic', 'all']).default('real'),
  freshness: z.enum(['known', 'unknown']).optional(),
  cursor: z.string().regex(/^[A-Za-z0-9_-]{1,512}$/u).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(['collectedAt', 'title']).default('collectedAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).strict();
export const publicReportsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(10),
  datasetType: z.enum(['real', 'synthetic', 'all']).default('real'),
}).strict();
export const jobIdSchema = id;
export const reportIdSchema = z.string().uuid();
