import { z } from 'zod';
import { mapZodError } from '../../http/error-envelope.js';

const normalizedEmail = z.string().trim().email().max(255).transform((value) => value.toLowerCase());

export const orgDirectAssignmentBodySchema = z.strictObject({
  email: normalizedEmail,
  roles: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
  reason: z.string().trim().min(1).max(500).refine(
    (value) => !/[\u0000-\u001F\u007F]/u.test(value),
    'Reason must not contain control characters',
  ),
});

export const orgShareBodySchema = z.strictObject({
  shareCode: z.enum(['ORG_COMPARABLE_COHORT_PULSE', 'ORG_PUBLISHED_OUTCOMES']),
  reason: orgDirectAssignmentBodySchema.shape.reason,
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
  reason: z.string().trim().min(1).max(500).refine(
    (value) => !/[\u0000-\u001F\u007F]/u.test(value),
    'Reason must not contain control characters',
  ),
});

export function parseOrgMembershipRevocationBody(payload) {
  const parsed = orgMembershipRevocationBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}

export const orgMembershipRolesUpdateBodySchema = z.strictObject({
  // Empty is allowed only for an Organization Admin, who keeps that role (checked by the service).
  roles: z.array(z.string().trim().min(1).max(40)).max(10),
  reason: z.string().trim().min(1).max(500).refine(
    (value) => !/[\u0000-\u001F\u007F]/u.test(value),
    'Reason must not contain control characters',
  ),
});

export function parseOrgMembershipRolesUpdateBody(payload) {
  const parsed = orgMembershipRolesUpdateBodySchema.safeParse(payload);
  if (!parsed.success) throw mapZodError(parsed.error);
  return parsed.data;
}
