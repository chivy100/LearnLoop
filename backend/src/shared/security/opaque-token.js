import { createHash, randomBytes } from 'node:crypto';

/**
 * Generate a 32-byte cryptographically random opaque token in Base64URL.
 * Lives in shared/security so domain services do not import HTTP cookie helpers.
 */
export function generateOpaqueRefreshToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * Compute exact 32-byte SHA-256 binary digest matching MySQL BINARY(32) storage.
 */
export function hashOpaqueTokenSha256(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    return null;
  }
  return createHash('sha256').update(rawToken, 'utf8').digest();
}
