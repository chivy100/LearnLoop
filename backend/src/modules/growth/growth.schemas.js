import { z, ZodError } from 'zod';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import { isValidCalendarDateString } from '../../shared/date-helpers.js';

const id = z.string().regex(/^[1-9]\d{0,19}$/u);
const date = z.string().superRefine((value, context) => {
  if (!isValidCalendarDateString(value)) context.addIssue({ code: 'custom', message: 'Enter a real YYYY-MM-DD calendar date.', params: { appErrorCode: 'INVALID_CALENDAR_DATE', issueCode: 'INVALID_CALENDAR_DATE' } });
});
const visibility = z.enum(['private', 'public_in_community']);

function parse(schema, payload) {
  try { return schema.parse(payload); } catch (error) {
    if (error instanceof ZodError) {
      const typed = error.issues.find((issue) => issue.params?.appErrorCode);
      if (typed) throw new AppError({ statusCode: 422, code: typed.params.appErrorCode, message: 'Growth request validation failed', details: error.issues.map((issue) => ({ field: issue.path.join('.') || '<body/root>', issue: issue.params?.issueCode ?? issue.code, message: issue.message })) });
      throw mapZodError(error);
    }
    throw error;
  }
}

export const profilePatchSchema = z.strictObject({
  headline: z.string().trim().max(200).nullable().optional(),
  bio: z.string().trim().max(1500).nullable().optional(),
  headlineVisibility: visibility.optional(),
  bioVisibility: visibility.optional(),
}).refine((value) => Object.keys(value).length > 0, 'At least one allowlisted profile field is required.');

export const careerGoalCreateSchema = z.strictObject({
  canonicalRoleId: id,
  currentLevel: z.enum(['explorer', 'beginner', 'intermediate', 'advanced']).nullable().optional(),
  targetDate: date.nullable().optional(),
  weeklyTimeBudget: z.number().int().min(1).max(168).nullable().optional(),
  isPrimary: z.boolean().optional(),
  status: z.enum(['active', 'completed', 'paused', 'archived']).optional(),
});
export const careerGoalPatchSchema = z.strictObject({
  currentLevel: z.enum(['explorer', 'beginner', 'intermediate', 'advanced']).nullable().optional(),
  targetDate: date.nullable().optional(),
  weeklyTimeBudget: z.number().int().min(1).max(168).nullable().optional(),
  isPrimary: z.boolean().optional(),
  status: z.enum(['active', 'completed', 'paused', 'archived']).optional(),
}).refine((value) => Object.keys(value).length > 0, 'At least one goal field is required.');

export const roadmapSchema = z.strictObject({ title: z.string().trim().min(1).max(160), careerGoalId: id.nullable().optional() });
export const roadmapPatchSchema = roadmapSchema.partial().refine((value) => Object.keys(value).length > 0, 'At least one roadmap field is required.');
export const roadmapItemSchema = z.strictObject({
  canonicalSkillId: id.nullable().optional(),
  title: z.string().trim().min(1).max(200),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueDate: date.nullable().optional(),
  status: z.enum(['not_started', 'in_progress', 'blocked', 'completed', 'skipped']).optional(),
});
export const roadmapItemPatchSchema = roadmapItemSchema.partial().refine((value) => Object.keys(value).length > 0, 'At least one item field is required.');
export const reorderSchema = z.strictObject({ itemIds: z.array(id).min(1).max(200).refine((ids) => new Set(ids).size === ids.length, 'Item IDs must be unique.') });

export const journalSchema = z.strictObject({ title: z.string().trim().min(1).max(180), body: z.string().refine((value) => value.trim().length > 0, 'Write something in the journal entry.') });
export const journalPatchSchema = journalSchema.partial().refine((value) => Object.keys(value).length > 0, 'At least one journal field is required.');
export const consentGrantSchema = z.strictObject({
  granteeUserId: id,
  orgId: z.string().uuid(),
  purpose: z.enum(['mentoring', 'progress_review', 'career_advice']),
});

export const skillPatchSchema = z.strictObject({
  proficiencyLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  archived: z.boolean().optional(),
}).refine((value) => Object.keys(value).length === 1, 'Change the level or the archive state, one at a time.');
export const skillCreateSchema = z.strictObject({ canonicalSkillId: id, proficiencyLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional() });

export const skillCheckSubmitSchema = z.strictObject({
  userSkillId: id,
  answers: z.array(z.strictObject({
    questionId: z.string().trim().min(1).max(80),
    optionId: z.string().trim().min(1).max(80),
  })).min(1).max(100).refine(
    (items) => new Set(items.map((item) => item.questionId)).size === items.length,
    'Duplicate questionId is not allowed.',
  ),
});

export const evidencePatchSchema = z.strictObject({
  title: z.string().trim().min(1).max(160).optional(),
  evidenceType: z.enum(['github', 'portfolio', 'public_demo', 'external_document']).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  evidenceUrl: z.string().trim().min(1).max(500).optional(),
  completedOn: date.nullable().optional(),
  archived: z.boolean().optional(),
}).superRefine((value, context) => {
  if (value.archived !== undefined && Object.keys(value).length > 1) context.addIssue({ code: 'custom', message: 'Change the archive state on its own.' });
  if (Object.keys(value).length === 0) {
    context.addIssue({ code: 'custom', message: 'At least one evidence field is required.' });
  }
  if (value.evidenceUrl !== undefined) {
    let parsed;
    try {
      parsed = new URL(value.evidenceUrl);
    } catch {
      context.addIssue({ code: 'custom', path: ['evidenceUrl'], message: 'Enter a valid HTTP or HTTPS URL.' });
    }
    if (parsed && !['http:', 'https:'].includes(parsed.protocol)) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceUrl'],
        message: 'Only HTTP and HTTPS URLs are supported.',
        params: { appErrorCode: 'UNSAFE_URL_SCHEME', issueCode: 'UNSAFE_URL_SCHEME' },
      });
    }
    if (parsed && (parsed.username !== '' || parsed.password !== '')) {
      context.addIssue({ code: 'custom', path: ['evidenceUrl'], message: 'URLs containing credentials are not supported.' });
    }
  }
});

export const gapAiExplainSchema = z.strictObject({
  goalId: id.nullable().optional(),
});

export const evidenceShareSchema = z.strictObject({ orgId: z.string().uuid() });
export const evidenceReviewDecisionSchema = z.strictObject({ outcome: z.enum(['approved', 'needs_revision', 'rejected']), notes: z.string().trim().max(1000).nullable().optional(), reviewedLevel: z.enum(['beginner', 'intermediate', 'advanced']).optional() }).superRefine((value, context) => {
  if (['needs_revision', 'rejected'].includes(value.outcome) && !value.notes?.trim()) context.addIssue({ code: 'custom', path: ['notes'], message: 'A review note is required for this outcome.' });
});

export function parseProfilePatchBody(payload) { return parse(profilePatchSchema, payload); }
export function parseCareerGoalCreateBody(payload) { return parse(careerGoalCreateSchema, payload); }
export function parseCareerGoalPatchBody(payload) { return parse(careerGoalPatchSchema, payload); }
export function parseRoadmapBody(payload) { return parse(roadmapSchema, payload); }
export function parseRoadmapPatchBody(payload) { return parse(roadmapPatchSchema, payload); }
export function parseRoadmapItemBody(payload) { return parse(roadmapItemSchema, payload); }
export function parseRoadmapItemPatchBody(payload) { return parse(roadmapItemPatchSchema, payload); }
export function parseReorderBody(payload) { return parse(reorderSchema, payload); }
export function parseJournalBody(payload) { return parse(journalSchema, payload); }
export function parseJournalPatchBody(payload) { return parse(journalPatchSchema, payload); }
export function parseConsentGrantBody(payload) { return parse(consentGrantSchema, payload); }
export function parseSkillPatchBody(payload) { return parse(skillPatchSchema, payload); }
export function parseSkillCreateBody(payload) { return parse(skillCreateSchema, payload); }
export function parseSkillCheckSubmitBody(payload) { return parse(skillCheckSubmitSchema, payload); }
export function parseEvidencePatchBody(payload) { return parse(evidencePatchSchema, payload); }
export function parseGapAiExplainBody(payload) { return parse(gapAiExplainSchema, payload); }
export function parseEvidenceShareBody(payload) { return parse(evidenceShareSchema, payload); }
export function parseEvidenceReviewDecisionBody(payload) { return parse(evidenceReviewDecisionSchema, payload); }
