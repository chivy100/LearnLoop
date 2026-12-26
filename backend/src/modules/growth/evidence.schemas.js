import { z, ZodError } from 'zod';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';
import { isValidCalendarDateString } from '../../shared/date-helpers.js';

const evidenceTypes = ['github', 'portfolio', 'public_demo', 'external_document'];
export const createEvidenceBodySchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  evidenceType: z.enum(evidenceTypes).default('github'),
  description: z.string().trim().max(1000).nullable().optional(),
  evidenceUrl: z.string().trim().min(1).max(500),
  completedOn: z.string().nullable().optional(),
  shareScope: z.literal('private').default('private'),
}).superRefine((value, context) => {
  let parsed;
  try {
    parsed = new URL(value.evidenceUrl);
  } catch {
    context.addIssue({ code: 'custom', path: ['evidenceUrl'], message: 'Enter a valid HTTP or HTTPS URL' });
  }
  if (parsed && !['http:', 'https:'].includes(parsed.protocol)) {
    context.addIssue({
      code: 'custom',
      path: ['evidenceUrl'],
      message: 'Only HTTP and HTTPS URLs are supported',
      params: { appErrorCode: 'UNSAFE_URL_SCHEME', issueCode: 'UNSAFE_URL_SCHEME' },
    });
  }
  if (parsed && (parsed.username !== '' || parsed.password !== '')) {
    context.addIssue({ code: 'custom', path: ['evidenceUrl'], message: 'URLs containing credentials are not supported' });
  }
  if (value.completedOn !== undefined && value.completedOn !== null && !isValidCalendarDateString(value.completedOn)) {
    context.addIssue({
      code: 'custom',
      path: ['completedOn'],
      message: 'Expected a valid YYYY-MM-DD calendar date',
      params: { appErrorCode: 'INVALID_CALENDAR_DATE', issueCode: 'INVALID_CALENDAR_DATE' },
    });
  }
});

export function parseCreateEvidenceBody(payload) {
  try {
    return createEvidenceBodySchema.parse(payload);
  } catch (error) {
    if (error instanceof ZodError) {
      const typedIssue = error.issues.find((issue) => (
        ['UNSAFE_URL_SCHEME', 'INVALID_CALENDAR_DATE'].includes(issue.params?.appErrorCode)
      ));
      if (typedIssue) {
        throw new AppError({
          statusCode: 422,
          code: typedIssue.params.appErrorCode,
          message: 'Evidence request validation failed',
          details: error.issues.map((issue) => ({
            field: issue.path.join('.') || '<body/root>',
            issue: issue.params?.issueCode ?? issue.code,
            message: issue.message,
          })),
        });
      }
      throw mapZodError(error);
    }
    throw error;
  }
}

export function parsePositiveId(value, field = 'id') {
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/u.test(value)) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'A valid identifier is required',
      details: [{ field, issue: 'INVALID_ID', message: 'Expected a positive decimal identifier' }],
    });
  }
  return value;
}
