import { z } from 'zod';
import { AppError, mapZodError } from '../../shared/errors/app-error.js';

const normalizedEmail = z.string().trim().email().max(255).transform((value) => value.toLowerCase());
const uuid = z.string().uuid();
const reason = z.string().trim().min(1).max(500).refine(
  (value) => !/[\u0000-\u001F\u007F]/u.test(value),
  'Reason must not contain control characters',
);
const stepUpPassword = z.string().min(1).max(128);

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const NUMERIC_ID_PATTERN = /^[1-9]\d{0,19}$/u;

// Who takes over each study group that would lose its owner; one choice per group.
const communityOwnerSuccessors = z.array(z.strictObject({ groupPublicId: uuid, successorUserPublicId: uuid })).max(100)
  .refine((entries) => new Set(entries.map((entry) => entry.groupPublicId.toLowerCase())).size === entries.length, 'Duplicate groupPublicId in communityOwnerSuccessors')
  .optional();

// --- Org assignment schemas ---
export const orgDirectAssignmentBodySchema = z.strictObject({
  email: normalizedEmail,
  roles: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  reason,
});

export const orgShareBodySchema = z.strictObject({
  shareCode: z.enum(['ORG_COMPARABLE_COHORT_PULSE', 'ORG_PUBLISHED_OUTCOMES']),
  reason,
});

export function parseOrgShareBody(payload) {
  const parsed = orgShareBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}

export function parseOrgDirectAssignmentBody(payload) {
  const parsed = orgDirectAssignmentBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}

export const orgMembershipRevocationBodySchema = z.strictObject({
  reason,
  communityOwnerSuccessors,
});

export function parseOrgMembershipRevocationBody(payload) {
  const parsed = orgMembershipRevocationBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}

export const orgMembershipRolesUpdateBodySchema = z.strictObject({
  // Empty is allowed only for an Organization Admin, who keeps that role (checked by the service).
  roles: z.array(z.string().trim().min(1).max(40)).max(10),
  reason,
  communityOwnerSuccessors,
});

export function parseOrgMembershipRolesUpdateBody(payload) {
  const parsed = orgMembershipRolesUpdateBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}

// --- Platform Admin schemas ---
export const createOrgBodySchema = z.object({ name: z.string().trim().min(1).max(200), stepUpPassword, allowDuplicateName: z.boolean().optional() }).strict();
export const orgStatusBodySchema = z.object({ status: z.enum(['approved', 'suspended']), reason, stepUpPassword }).strict();
export const orgAdminBodySchema = z.object({ userId: uuid, stepUpPassword, replaceRoles: z.boolean().optional(), reason: reason.optional() }).strict();
export const orgAdminRevokeBodySchema = z.object({ userId: uuid, reason, stepUpPassword, communityOwnerSuccessors }).strict();
export const moderatorBodySchema = z.object({ action: z.enum(['grant', 'revoke']), roleCode: z.literal('PLATFORM_MODERATOR'), reason, stepUpPassword }).strict();
export const roleRequestBodySchema = z.object({ userId: uuid, roleCode: z.enum(['PLATFORM_ADMIN', 'PLATFORM_MODERATOR']), action: z.enum(['grant', 'revoke', 'resign']).default('grant'), reason, evidenceRef: z.string().trim().max(200).optional(), stepUpPassword }).strict();
export const roleDecisionBodySchema = z.object({ decision: z.enum(['approve', 'reject', 'recuse', 'cancel']), stepUpPassword }).strict();
export const incidentReviewBodySchema = z.object({ note: reason, stepUpPassword }).strict();

// A number from another tool, when there is one. The system numbers its own records.
const externalRef = z.string().trim().max(100).refine((value) => !/[\u0000-\u001F\u007F]/u.test(value)).optional();

export const accountStatusBodySchema = z.object({
  status: z.enum(['active', 'suspended']),
  reason,
  stepUpPassword,
  externalRef,
}).strict();

export const closureRequestBodySchema = z.object({
  reason,
  stepUpPassword,
  communityOwnerSuccessors,
}).strict();

export const closureDecisionBodySchema = z.object({ decision: z.enum(['approve', 'reject', 'cancel']), stepUpPassword }).strict();

export const orgListQuerySchema = z.object({
  search: z.string().max(200).optional().default(''),
  status: z.enum(['draft', 'approved', 'suspended']).optional().nullable(),
  sort: z.enum(['name', 'status', 'createdAt']).optional().default('name'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
}).strict();

export const closureSuccessorQuerySchema = z.object({ q: z.string().max(100).optional().default(''), organizationId: uuid.optional() }).strict();
export const successorQuerySchema = z.object({ q: z.string().max(100).optional().default('') }).strict();
export const groupOwnerBodySchema = z.object({ userPublicId: uuid, reason }).strict();

export const userListQuerySchema = z.object({
  search: z.string().max(255).optional().default(''),
  status: z.enum(['pending_verification', 'active', 'suspended', 'disabled_pseudonymized']).optional().nullable(),
  emailVerified: z.enum(['true', 'false']).optional().transform((value) => value === undefined ? null : value === 'true'),
  platformRole: z.enum(['learner', 'platform_moderator', 'platform_admin']).optional().nullable(),
  sort: z.enum(['displayName', 'createdAt']).optional().default('displayName'),
  direction: z.enum(['asc', 'desc']).optional().default('asc'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
}).strict();

// --- Audit viewer query schema ---
// Codes whose label in the reader's language matches the search text, as a comma-separated list.
const codeList = z.string().max(6000).regex(/^[A-Za-z_]+(?:,[A-Za-z_]+)*$/u).transform((value) => value.split(',')).optional();

export const auditLogQuerySchema = z.object({
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  actionType: z.string().optional(),
  outcome: z.enum(['success', 'denied', 'failed']).optional(),
  q: z.string().trim().max(100).optional(),
  qActions: codeList,
  qTargetTypes: codeList,
  sortBy: z.enum(['createdAt', 'actionType']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  limit: z.preprocess((value) => value === undefined ? 20 : Number(value), z.union([z.literal(20), z.literal(100)])),
  offset: z.preprocess((value) => value === undefined ? 0 : Number(value), z.number().int().min(0).max(1_000_000)),
}).strict();

export function parsePlatformSchema(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed for request payload',
      details: result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        issue: issue.code,
        message: issue.message,
      })),
    });
  }
  return result.data;
}

export function parseAuditLogQuery(value) {
  const result = auditLogQuerySchema.safeParse(value);
  if (!result.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Audit log query is invalid',
    });
  }
  return result.data;
}

export function requireUuidParam(value, resourceName) {
  if (!uuid.safeParse(value).success) {
    throw new AppError({
      statusCode: 404,
      code: 'RESOURCE_NOT_FOUND',
      message: `${resourceName} resource not found`,
    });
  }
  return value;
}
