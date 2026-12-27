import { z } from 'zod';
import { isInternalHost } from '../../shared/public-url.js';

export const MARKET_SOURCE_RUBRIC_CRITERIA = Object.freeze([
  'tos_legal',
  'geography_vn_eligibility',
  'freshness_cadence',
  'valid_records',
  'cross_source_deduplication',
  'field_completeness',
  'canonical_role_skill_mapping',
  'sample_representativeness',
  'reliability_provenance',
]);

const geographyValues = ['vn_onsite_hybrid', 'vn_eligible_remote', 'international_labeled'];
const sourceKinds = ['real', 'synthetic'];
const rubricItemSchema = z.object({
  criterion: z.enum(MARKET_SOURCE_RUBRIC_CRITERIA),
  result: z.enum(['pass', 'fail']),
  notes: z.string().max(2000),
}).strict().superRefine((value, context) => {
  if (value.result === 'fail' && value.notes.trim().length === 0) {
    context.addIssue({ code: 'custom', path: ['notes'], message: 'Explain every failed source criterion' });
  }
});

function validateUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === '' && !isInternalHost(url.hostname);
  } catch {
    return false;
  }
}

const httpUrlSchema = z.string().trim().min(1).max(2048).refine(validateUrl, {
  message: 'Use an absolute public HTTP or HTTPS URL without embedded credentials',
});
const notesSchema = z.string().trim().min(1).refine((value) => Buffer.byteLength(value, 'utf8') <= 65_535, {
  message: 'Notes exceed the MySQL TEXT byte limit',
});

export const marketSourceMetadataSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sourceKind: z.enum(sourceKinds),
  publisherOwner: z.string().trim().min(1).max(200),
  referenceUrl: httpUrlSchema,
  evidenceReferenceUrl: httpUrlSchema,
  geographyScope: z.enum(geographyValues),
  legalBasis: z.string().trim().min(1).max(500),
  tosAndDataRightsNotes: notesSchema,
  rubric: z.array(rubricItemSchema).length(MARKET_SOURCE_RUBRIC_CRITERIA.length),
}).strict().superRefine((value, context) => {
  const seen = new Set(value.rubric.map((item) => item.criterion));
  if (seen.size !== MARKET_SOURCE_RUBRIC_CRITERIA.length
    || MARKET_SOURCE_RUBRIC_CRITERIA.some((criterion) => !seen.has(criterion))) {
    context.addIssue({ code: 'custom', path: ['rubric'], message: 'Provide each of the nine source criteria exactly once' });
  }
});

export const marketSourceListQuerySchema = z.object({
  after: z.string().regex(/^[1-9][0-9]{0,19}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['candidate', 'verified_active', 'hidden', 'archived', 'rejected']).optional(),
}).strict();

export function isMarketSourceVettingComplete(source) {
  const result = marketSourceMetadataSchema.safeParse({
    name: source?.name,
    sourceKind: source?.sourceKind,
    publisherOwner: source?.publisherOwner,
    referenceUrl: source?.referenceUrl,
    evidenceReferenceUrl: source?.evidenceReferenceUrl,
    geographyScope: source?.geographyScope,
    legalBasis: source?.legalBasis,
    tosAndDataRightsNotes: source?.tosAndDataRightsNotes,
    rubric: source?.rubric,
  });
  return result.success && result.data.rubric.every((item) => item.result === 'pass');
}
