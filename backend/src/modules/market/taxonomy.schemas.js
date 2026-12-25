import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const code = z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/);
export const taxonomyListQuerySchema = z.object({ includeDeprecated: z.enum(['true', 'false']).default('false') }).strict();
export const roleSchema = z.object({ code, name: z.string().trim().min(1).max(150), domainTrack: z.enum(['software_engineering', 'ai_data', 'cloud_infrastructure']) }).strict();
export const skillSchema = z.object({ code, name: z.string().trim().min(1).max(150), category: z.string().trim().max(80).nullable().optional() }).strict();
export const roleUpdateSchema = z.object({ name: z.string().trim().min(1).max(150), domainTrack: z.enum(['software_engineering', 'ai_data', 'cloud_infrastructure']) }).strict();
export const skillUpdateSchema = z.object({ name: z.string().trim().min(1).max(150), category: z.string().trim().max(80).nullable().optional() }).strict();
export const aliasSchema = z.object({ canonicalSkillId: id, alias: z.string().trim().min(1).max(150) }).strict();
export const requirementSchema = z.object({ canonicalRoleId: id, canonicalSkillId: id, importanceTier: z.enum(['core_required', 'nice_to_have']).default('core_required'), weightPct: z.number().min(0).max(100).default(1) }).strict();
export const taxonomyIdSchema = id;
export const taxonomyRequirementIdsSchema = z.object({ canonicalRoleId: id, canonicalSkillId: id }).strict();
export const taxonomyProposalSchema = z.discriminatedUnion('proposalKind', [
  z.object({ proposalKind: z.literal('alias_to_skill'), proposedTerm: z.string().trim().min(1).max(150), targetSkillId: id }).strict(),
  z.object({ proposalKind: z.literal('new_skill'), proposedTerm: z.string().trim().min(1).max(150) }).strict(),
  z.object({ proposalKind: z.literal('new_role'), proposedTerm: z.string().trim().min(1).max(150) }).strict(),
]);
export const taxonomyProposalReviewSchema = z.object({ decision: z.enum(['approve', 'reject']), domainTrack: z.enum(['software_engineering', 'ai_data', 'cloud_infrastructure']).optional(), category: z.string().trim().max(80).nullable().optional(), reviewNote: z.string().trim().max(500).nullable().optional() }).strict();
export const taxonomyAiSuggestSchema = z.object({
  terms: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.terms).size !== value.terms.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['terms'],
      message: 'Terms must be unique',
    });
  }
});
