import { z } from 'zod';
import { AppError } from '../shared/errors/app-error.js';
import { validateNewPasswordPolicy } from '../modules/identity/password-policy.js';

export const cliBootstrapInputSchema = z.strictObject({
  email: z.string().trim().email().max(255),
  displayName: z.string().trim().min(1).max(120),
  password: z.string(),
  reason: z.string().trim().min(20).max(500),
  confirmationToken: z.literal('CONFIRM_ISOLATED_PLATFORM_ADMIN_BOOTSTRAP'),
});

/**
 * Pure preflight guard:
 * - Fail-closed in production unless explicit non-default break-glass authorization is handled separately
 * - Enforces approved 15..128 Unicode code-point NFC password policy + internal/context-specific blocklist
 * - MySQL execution remains BLOCKED until Database Provisioning authorization
 */
export function validateAdminBootstrapPreflight({
  appEnv,
  nodeEnv,
  rawInput,
  allowProdBreakGlass = false,
}) {
  const normalizedAppEnv = typeof appEnv === 'string' ? appEnv.trim().toLowerCase() : '';
  const normalizedNodeEnv = typeof nodeEnv === 'string' ? nodeEnv.trim().toLowerCase() : '';
  const isProd = normalizedAppEnv === 'production' || normalizedNodeEnv === 'production';
  if (isProd && !allowProdBreakGlass) {
    throw new AppError({
      statusCode: 403,
      code: 'BOOTSTRAP_PROD_BLOCKED',
      message: 'CLI-ID-07 bootstrap is strictly blocked in production environments without explicit break-glass governance',
    });
  }

  const parsed = cliBootstrapInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid CLI-ID-07 bootstrap input',
      details: parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || '<input>',
        issue: 'VALIDATION_ERROR',
        message: issue.message,
      })),
    });
  }

  const emailNormalized = parsed.data.email.trim().toLowerCase();
  const displayName = parsed.data.displayName.trim();

  // Enforce 15..128 NFC code-point policy + internal & context-specific blocklist (never logs password)
  validateNewPasswordPolicy(
    parsed.data.password,
    { email: emailNormalized, displayName },
    'password',
  );

  return Object.freeze({
    emailNormalized,
    emailDisplay: parsed.data.email.trim(),
    displayName,
    reason: parsed.data.reason.trim(),
    passwordPolicyStatus: 'ENFORCED_V1_15_TO_128_NFC',
    hashingDependencyStatus: 'ARGON2ID_0_45_3_ABI_VERIFIED',
    dbExecutionStatus: 'BLOCKED_DB_PROVISIONING',
  });
}
