import { z } from 'zod';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';

export const AUDIENCE_SCOPES = Object.freeze([
  'public_in_group',
  'private_to_recipient',
  'anonymous_mode',
]);

export const AUDIENCE_RANK = Object.freeze({
  public_in_group: 0,
  private_to_recipient: 1,
  anonymous_mode: 2,
});

export const MIN_REASON_LENGTH = 20;
export const MAX_REASON_LENGTH = 500;
export const MAX_APPROVAL_REF_LENGTH = 128;

const CASE_REF_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/u;

const reasonSchema = z
  .string()
  .trim()
  .refine(
    (value) => [...value].length >= MIN_REASON_LENGTH && [...value].length <= MAX_REASON_LENGTH,
    `Reason must be between ${MIN_REASON_LENGTH} and ${MAX_REASON_LENGTH} characters`,
  )
  .refine(
    (value) => !CONTROL_CHARS_PATTERN.test(value),
    'Reason must not contain control characters',
  );

const approvalRefSchema = z
  .string()
  .trim()
  .min(1, 'Approval reference is required')
  .max(MAX_APPROVAL_REF_LENGTH, `Approval reference must be ${MAX_APPROVAL_REF_LENGTH} characters or fewer`)
  .refine(
    (value) => !CONTROL_CHARS_PATTERN.test(value),
    'Approval reference must not contain control characters',
  );

const currentPasswordSchema = z
  .string()
  .min(1, 'Current password is required')
  .max(1024, 'Current password exceeds maximum length');

const exceptionalAccessBodySchema = z.strictObject({
  approvalRef: approvalRefSchema,
  reason: reasonSchema,
  currentPassword: currentPasswordSchema,
});

const audienceNarrowingBodySchema = z.strictObject({
  targetAudience: z.enum(AUDIENCE_SCOPES),
  reason: reasonSchema,
  currentPassword: currentPasswordSchema,
});

/**
 * Strictly parse a support case reference route parameter (canonical UUID format, no padding/control chars).
 */
export function parseCaseRef(raw) {
  if (typeof raw !== 'string' || !CASE_REF_UUID_PATTERN.test(raw)) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid support case reference',
      details: [{ field: 'caseRef', issue: 'INVALID_CASE_REF', message: 'caseRef must be a valid UUID' }],
    });
  }
  return raw.toLowerCase();
}

/**
 * Parse exceptional identity access request body.
 */
export function parseExceptionalAccessBody(body) {
  const parsed = exceptionalAccessBodySchema.safeParse(body);
  if (!parsed.success) throw mapZodError(parsed.error);
  return Object.freeze({
    approvalRef: parsed.data.approvalRef,
    reason: parsed.data.reason,
    currentPassword: parsed.data.currentPassword,
  });
}

/**
 * Parse audience narrowing request body.
 */
export function parseAudienceNarrowingBody(body) {
  const parsed = audienceNarrowingBodySchema.safeParse(body);
  if (!parsed.success) throw mapZodError(parsed.error);
  return Object.freeze({
    targetAudience: parsed.data.targetAudience,
    reason: parsed.data.reason,
    currentPassword: parsed.data.currentPassword,
  });
}
