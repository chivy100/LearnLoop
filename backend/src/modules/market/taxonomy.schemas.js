import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const code = z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/);
const name = z.string().trim().min(1).max(150);
const domainTrack = z.enum(['software_engineering', 'ai_data', 'cloud_infrastructure']);
const category = z.string().trim().max(80).nullable().optional();
const proposal = (kind, fields) => z.object({ proposalKind: z.literal(kind), ...fields }).strict();

export const taxonomyListQuerySchema = z.object({ includeDeprecated: z.enum(['true', 'false']).default('false') }).strict();
// Used by the reference-list command, which adds the reviewed list shipped with the code.
export const skillSchema = z.object({ code, name, category }).strict();
export const aliasSchema = z.object({ canonicalSkillId: id, alias: name }).strict();
export const taxonomyIdSchema = id;
export const taxonomyProposalSchema = z.discriminatedUnion('proposalKind', [
  proposal('new_skill', { proposedTerm: name, code: code.optional(), category }),
  proposal('new_role', { proposedTerm: name, code: code.optional(), domainTrack: domainTrack.optional() }),
  proposal('alias_to_skill', { proposedTerm: name, targetSkillId: id }),
  proposal('edit_role', { targetRoleId: id, name, domainTrack }),
  proposal('edit_skill', { targetSkillId: id, name, category }),
  proposal('retire_role', { targetRoleId: id, replacementId: id.nullable().optional() }),
  proposal('retire_skill', { targetSkillId: id, replacementId: id.nullable().optional() }),
  proposal('restore_role', { targetRoleId: id }),
  proposal('restore_skill', { targetSkillId: id }),
  proposal('remove_alias', { aliasId: id }),
  proposal('add_requirement', { targetRoleId: id, targetSkillId: id, importanceTier: z.enum(['core_required', 'nice_to_have']), weightPct: z.number().min(0).max(100) }),
  proposal('remove_requirement', { targetRoleId: id, targetSkillId: id }),
]);
export const taxonomyProposalReviewSchema = z.object({ decision: z.enum(['approve', 'reject']), domainTrack: domainTrack.optional(), category, reviewNote: z.string().trim().max(500).nullable().optional() }).strict()
  .superRefine((value, ctx) => {
    if (value.decision === 'reject' && !value.reviewNote) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reviewNote'], message: 'A reason is required to reject a proposal' });
  });
export const taxonomyProposalViewSchema = z.enum(['pending', 'decided']).default('pending');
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
