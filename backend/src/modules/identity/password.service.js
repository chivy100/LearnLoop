import argon2 from 'argon2';
import {
  normalizePasswordPreserveWhitespace,
  validateLoginPasswordInput,
  validateNewPasswordPolicy,
} from './password-policy.js';

/**
 * Approved V1 Argon2id configuration:
 * - Argon2id only (random per-password salt via library, full PHC encoded string, zero pepper)
 * - memoryCost: 19456 KiB (19 MiB), timeCost: 2, parallelism: 1
 */
export const ARGON2ID_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

const ARGON2ID_PHC_PREFIX = '$argon2id$';

/**
 * Validate and hash a new/changed password with Argon2id after NFC normalization.
 * Never trims spaces, never truncates, and never logs passwords or hashes.
 */
export async function hashNewPassword(rawPassword, context = {}) {
  const normalizedPassword = validateNewPasswordPolicy(rawPassword, context);
  return argon2.hash(normalizedPassword, ARGON2ID_OPTIONS);
}

/**
 * Check whether an encoded PHC hash string uses Argon2id format cleanly.
 */
export function isArgon2idPhcHash(encodedHash) {
  return typeof encodedHash === 'string' && encodedHash.startsWith(ARGON2ID_PHC_PREFIX);
}

/**
 * Check whether an existing Argon2id hash should be rehashed against current PO parameters.
 */
export function needsPasswordRehash(encodedHash) {
  if (!isArgon2idPhcHash(encodedHash)) {
    return true;
  }
  try {
    return argon2.needsRehash(encodedHash, ARGON2ID_OPTIONS);
  } catch {
    return true;
  }
}

/**
 * Verify a candidate password against an encoded Argon2id PHC hash using exact NFC normalization (no trimming/truncation).
 * Returns boolean false fail-closed on invalid/non-Argon2id hashes or invalid input rather than leaking parser internals.
 */
export async function verifyPasswordHash({ encodedHash, rawPassword }) {
  if (!isArgon2idPhcHash(encodedHash)) {
    return false;
  }

  let normalizedPassword;
  try {
    normalizedPassword = normalizePasswordPreserveWhitespace(rawPassword);
    // Still enforce login bounds without imposing min-15 or blocklist on existing accounts
    validateLoginPasswordInput(normalizedPassword);
  } catch {
    return false;
  }

  try {
    return await argon2.verify(encodedHash, normalizedPassword);
  } catch {
    return false;
  }
}
