import { AppError } from '../../shared/errors/app-error.js';

export const PASSWORD_POLICY_RULES = Object.freeze({
  minCodePoints: 15,
  maxCodePoints: 128,
  loginMinCodePoints: 1,
  loginMaxCodePoints: 128,
  normalizationForm: 'NFC',
  requireCharacterClasses: false,
  trimLeadingOrTrailingWhitespace: false,
});

// Reject NUL, C0 control chars (\u0000-\u001F), DEL (\u007F), and C1 control chars (\u0080-\u009F).
// Spaces (\u0020), printable ASCII, and valid non-control Unicode characters (incl. emoji & passphrases) are allowed.
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F-\u009F]/;

/**
 * Curated internal blocklist of default, weak, and application-context passwords (NFC + lowercased).
 * Limitation: This internal list does NOT replace an external breached-password corpus; keep documented in security baseline.
 */
export const INTERNAL_PASSWORD_BLOCKLIST = Object.freeze(
  new Set(
    [
      // Existing baseline defaults
      'admin',
      'admin123',
      'admin1234',
      'admin12345',
      'password',
      'password123',
      'password1234',
      '12345678',
      'learnloop',
      'changeme',
      // Common weak passwords & >=15-code-point predictable passphrases / patterns
      'letmein',
      'welcome',
      'qwerty',
      'qwerty123',
      '123456789',
      '1234567890',
      'iloveyou',
      'password1234567',
      'password12345678',
      'passwordpassword',
      'admin1234567890',
      'administrator123',
      'changeme1234567',
      'changemeimmediately',
      '123456789012345',
      '1234567890123456',
      '000000000000000',
      '111111111111111',
      'aaaaaaaaaaaaaaa',
      'qwertyuiopasdfg',
      'qwertyuiop12345',
      'correcthorsebatterystaple',
      'correct horse battery staple',
      // Application-specific defaults
      'learnloop123456',
      'learnloop1234567',
      'learnloop-admin',
      'learnloop_admin',
      'learnloop@admin',
      'learnloopplatform',
      'learnloop platform',
      'learnloop@learnloop.local',
      'admin@learnloop.local',
    ].map((item) => item.normalize('NFC').toLowerCase()),
  ),
);

export function countUnicodeCodePoints(str) {
  return Array.from(str).length;
}

/**
 * Normalize raw password string to NFC without trimming leading/trailing spaces or truncating.
 * Fails closed on non-string values or disallowed NUL/control characters.
 */
export function normalizePasswordPreserveWhitespace(rawPassword, fieldName = 'password') {
  if (typeof rawPassword !== 'string') {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `Invalid ${fieldName}: expected string`,
      details: [{ field: fieldName, issue: 'INVALID_TYPE', message: 'Expected string password' }],
    });
  }

  const nfc = rawPassword.normalize('NFC');
  if (CONTROL_CHAR_REGEX.test(nfc)) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `${fieldName} contains disallowed NUL or control characters`,
      details: [{ field: fieldName, issue: 'DISALLOWED_CONTROL_CHAR', message: 'Remove control characters' }],
    });
  }

  return nfc;
}

function buildExactContextBlocklist(context = {}) {
  const blocked = new Set();
  if (!context || typeof context !== 'object') return blocked;

  if (typeof context.email === 'string') {
    const emailNorm = context.email.normalize('NFC').trim().toLowerCase();
    if (emailNorm) {
      blocked.add(emailNorm);
      const atIdx = emailNorm.indexOf('@');
      if (atIdx > 0) {
        blocked.add(emailNorm.slice(0, atIdx));
      }
    }
  }

  if (typeof context.username === 'string') {
    const usernameNorm = context.username.normalize('NFC').trim().toLowerCase();
    if (usernameNorm) blocked.add(usernameNorm);
  }

  if (typeof context.displayName === 'string') {
    const displayNorm = context.displayName.normalize('NFC').trim().toLowerCase();
    if (displayNorm) {
      blocked.add(displayNorm);
      const collapsed = displayNorm.replace(/\s+/g, '');
      if (collapsed) blocked.add(collapsed);
    }
  }

  return blocked;
}

/**
 * Enforce V1 Password Policy for creation, reset, change, and CLI admin bootstrap:
 * - NFC normalization (spaces preserved, no truncation)
 * - Disallows whitespace-only and NUL/control chars
 * - 15..128 Unicode code points (NOT UTF-16 .length)
 * - Exact whole-password NFC+lowercased check against internal & context-specific blocklists (no arbitrary substring matching)
 */
export function validateNewPasswordPolicy(rawPassword, context = {}, fieldName = 'password') {
  const nfc = normalizePasswordPreserveWhitespace(rawPassword, fieldName);

  if (nfc.trim().length === 0) {
    throw new AppError({
      statusCode: 422,
      code: 'WEAK_OR_BLOCKED_PASSWORD',
      message: `${fieldName} does not meet security policy requirements`,
      details: [{ field: fieldName, issue: 'PASSWORD_WHITESPACE_ONLY', message: 'Password must contain non-whitespace characters' }],
    });
  }

  const codePointLength = countUnicodeCodePoints(nfc);
  if (codePointLength < PASSWORD_POLICY_RULES.minCodePoints) {
    throw new AppError({
      statusCode: 422,
      code: 'WEAK_OR_BLOCKED_PASSWORD',
      message: `${fieldName} must be at least ${PASSWORD_POLICY_RULES.minCodePoints} Unicode characters`,
      details: [{ field: fieldName, issue: 'PASSWORD_TOO_SHORT', message: `Minimum ${PASSWORD_POLICY_RULES.minCodePoints} Unicode characters required` }],
    });
  }

  if (codePointLength > PASSWORD_POLICY_RULES.maxCodePoints) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `${fieldName} must not exceed ${PASSWORD_POLICY_RULES.maxCodePoints} characters`,
      details: [{ field: fieldName, issue: 'PASSWORD_TOO_LONG', message: `Maximum ${PASSWORD_POLICY_RULES.maxCodePoints} Unicode characters allowed` }],
    });
  }

  const blocklistCandidate = nfc.toLowerCase();
  const contextBlocked = buildExactContextBlocklist(context);
  if (INTERNAL_PASSWORD_BLOCKLIST.has(blocklistCandidate) || contextBlocked.has(blocklistCandidate)) {
    // Never log or echo the blocked password value or matched blocklist entry
    throw new AppError({
      statusCode: 422,
      code: 'WEAK_OR_BLOCKED_PASSWORD',
      message: 'Chosen password does not meet security policy requirements',
      details: [{ field: fieldName, issue: 'PASSWORD_BLOCKLISTED', message: 'Choose a stronger, less predictable password' }],
    });
  }

  return nfc;
}

/**
 * Validate Login password input:
 * - Same NFC normalization & control-char safety (preserves spaces, no truncation)
 * - Minimum 1, maximum 128 Unicode code points; NO min-15 and NO blocklist applied on Login
 */
export function validateLoginPasswordInput(rawPassword, fieldName = 'password') {
  const nfc = normalizePasswordPreserveWhitespace(rawPassword, fieldName);
  const codePointLength = countUnicodeCodePoints(nfc);
  if (codePointLength < PASSWORD_POLICY_RULES.loginMinCodePoints) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `${fieldName} must not be empty`,
      details: [{ field: fieldName, issue: 'PASSWORD_TOO_SHORT', message: 'Password is required' }],
    });
  }
  if (codePointLength > PASSWORD_POLICY_RULES.loginMaxCodePoints) {
    throw new AppError({
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      message: `${fieldName} must not exceed ${PASSWORD_POLICY_RULES.loginMaxCodePoints} characters`,
      details: [{ field: fieldName, issue: 'PASSWORD_TOO_LONG', message: `Maximum ${PASSWORD_POLICY_RULES.loginMaxCodePoints} Unicode characters allowed` }],
    });
  }
  return nfc;
}
