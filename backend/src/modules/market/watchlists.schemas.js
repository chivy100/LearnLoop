import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,19}$/);
const target = z.object({
  canonicalRoleId: id.nullable().optional(),
  canonicalSkillId: id.nullable().optional(),
  jobPostingId: id.nullable().optional(),
}).strict().superRefine((value, context) => {
  if ([value.canonicalRoleId, value.canonicalSkillId, value.jobPostingId].filter((item) => item != null).length !== 1) {
    context.addIssue({ code: 'custom', message: 'Specify exactly one watchlist target' });
  }
});

export const watchlistIdSchema = id;
export const watchlistCreateSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict();
export const watchlistUpdateSchema = watchlistCreateSchema;
export const watchlistItemSchema = target;
export const watchlistListQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), after: id.optional() }).strict();
