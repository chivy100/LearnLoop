import { z, ZodError } from 'zod';
import { mapZodError } from '../../shared/errors/app-error.js';
import {
  validateLoginPasswordInput,
  validateNewPasswordPolicy,
} from './password-policy.js';

/**
 * Identity & Auth Zod DTO schemas.
 * - Rejects unknown fields (mass-assignment protection blocking role/orgId/status injection).
 * - Creation/Reset (and reusable internal change helper) enforce 15..128 Unicode code points, NFC normalization (spaces preserved), and blocklist checks.
 * - Preserves semantic error separation: WEAK_OR_BLOCKED_PASSWORD vs structural VALIDATION_ERROR.
 * - Login keeps 1..128 Unicode code points after NFC normalization without blocklist or min-15 restriction.
 */

const normalizedEmailSchema = z
  .string()
  .trim()
  .email()
  .max(255)
  .transform((email) => email.toLowerCase());

function zodValidateNewPassword(rawPassword, context, ctx, pathKey) {
  try {
    return validateNewPasswordPolicy(rawPassword, context, pathKey);
  } catch (err) {
    const firstDetail = err?.details?.[0];
    ctx.addIssue({
      code: 'custom',
      path: [pathKey],
      message: err?.message || 'Password violates policy requirements',
      params: {
        appErrorCode: err?.code === 'WEAK_OR_BLOCKED_PASSWORD' ? 'WEAK_OR_BLOCKED_PASSWORD' : 'VALIDATION_ERROR',
        issueCode: firstDetail?.issue || err?.code || 'VALIDATION_ERROR',
        issueMessage: firstDetail?.message || err?.message || 'Password violates policy requirements',
      },
    });
    return z.NEVER;
  }
}

function createLoginPasswordSchema(fieldName = 'password') {
  return z.string().superRefine((val, ctx) => {
    try {
      validateLoginPasswordInput(val, fieldName);
    } catch (err) {
      const firstDetail = err?.details?.[0];
      ctx.addIssue({
        code: 'custom',
        message: err?.message || 'Invalid password input',
        params: {
          appErrorCode: 'VALIDATION_ERROR',
          issueCode: firstDetail?.issue || 'VALIDATION_ERROR',
          issueMessage: firstDetail?.message || err?.message || 'Invalid password input',
        },
      });
    }
  }).transform((val) => val.normalize('NFC'));
}

export const loginPasswordSchema = createLoginPasswordSchema('password');

export const registerBodySchema = z
  .strictObject({
    email: normalizedEmailSchema,
    password: z.string(),
    displayName: z.string().trim().min(1).max(120),
  })
  .superRefine((data, ctx) => {
    zodValidateNewPassword(
      data.password,
      { email: data.email, displayName: data.displayName },
      ctx,
      'password',
    );
  })
  .transform((data) => ({
    ...data,
    password: data.password.normalize('NFC'),
  }));

export const verifyEmailBodySchema = z.strictObject({
  token: z.string().trim().min(16).max(512),
});

export const verifyEmailResendBodySchema = z.strictObject({
  email: normalizedEmailSchema,
});

/**
 * Login DTO enforces NFC + control-char + 1..128 code-point bounds without blocking legacy <15-char accounts.
 */
export const loginBodySchema = z.strictObject({
  email: normalizedEmailSchema,
  password: loginPasswordSchema,
});

export const passwordResetRequestBodySchema = z.strictObject({
  email: normalizedEmailSchema,
});

/**
 * Structural pre-check before resetting token lookup so invalid reset tokens fail with 401 INVALID_RESET_TOKEN
 * rather than being masked by WEAK_OR_BLOCKED_PASSWORD when a token is bogus, used, or expired.
 */
export const passwordResetConfirmStructuralSchema = z.strictObject({
  token: z.string().trim().min(16).max(512),
  newPassword: z.string(),
});

export function createPasswordResetConfirmBodySchema(accountContext = {}) {
  return z
    .strictObject({
      token: z.string().trim().min(16).max(512),
      newPassword: z.string(),
    })
    .superRefine((data, ctx) => {
      zodValidateNewPassword(data.newPassword, accountContext, ctx, 'newPassword');
    })
    .transform((data) => ({
      ...data,
      newPassword: data.newPassword.normalize('NFC'),
    }));
}

export const passwordResetConfirmBodySchema = createPasswordResetConfirmBodySchema();

/** Shape only, so that a wrong current password is reported before anything about the new one. */
export const passwordChangeStructuralSchema = z.strictObject({
  currentPassword: createLoginPasswordSchema('currentPassword'),
  newPassword: z.string(),
});

export function createPasswordChangeBodySchema(accountContext = {}) {
  return z
    .strictObject({
      currentPassword: createLoginPasswordSchema('currentPassword'),
      newPassword: z.string(),
    })
    .superRefine((data, ctx) => {
      zodValidateNewPassword(data.newPassword, accountContext, ctx, 'newPassword');
    })
    .transform((data) => ({
      ...data,
      newPassword: data.newPassword.normalize('NFC'),
    }));
}

export const passwordChangeBodySchema = createPasswordChangeBodySchema();

export const accountCloseBodySchema = z.object({
  confirmation: z.literal(true),
  currentPassword: createLoginPasswordSchema('currentPassword'),
}).strict();

export function parseStrictDto(schema, payload) {
  try {
    return schema.parse(payload);
  } catch (err) {
    if (err instanceof ZodError) {
      throw mapZodError(err);
    }
    throw err;
  }
}
