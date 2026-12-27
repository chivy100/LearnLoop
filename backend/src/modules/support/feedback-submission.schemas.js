import { z } from 'zod';
import { mapZodError } from '../../shared/errors/app-error.js';

const submissionSchema = z.strictObject({
  audienceScope: z.literal('anonymous_mode'),
  targetRecipientId: z.uuid(),
  topic: z.string().trim().min(1).refine((value) => [...value].length <= 160, 'Topic must be 160 characters or fewer'),
  body: z.string().refine((value) => value.trim().length > 0 && Buffer.byteLength(value, 'utf8') <= 65_535, 'Feedback body is required and must fit the supported text size'),
  disclosureConfirmed: z.literal(true),
  cohortId: z.union([z.string().regex(/^[1-9]\d{0,19}$/u), z.null()]).optional(),
});

/** Parse the bounded Org recipient-feedback slice. Group-public feedback uses its own route. */
export function parseOrgFeedbackSubmission(input) {
  const parsed = submissionSchema.safeParse(input);
  if (!parsed.success) throw mapZodError(parsed.error);
  const value = parsed.data;

  return Object.freeze({
    audienceScope: value.audienceScope,
    targetRecipientPublicId: value.targetRecipientId,
    topic: value.topic,
    body: value.body,
    cohortId: value.cohortId ?? null,
  });
}
