import { AppError } from '../../http/error-envelope.js';
import { verifyPasswordHash } from './password.service.js';

/**
 * Verify an administrative password step-up after the user row is locked and within the caller's
 * transaction. The password is never logged or returned. Credentials are read under the same TX.
 */
export async function verifyTransactionalPasswordStepUp({ tx, userId, password }) {
  if (!tx || typeof tx.execute !== 'function' || typeof password !== 'string' || password.length === 0) {
    throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
  }
  const [rows] = await tx.execute(
    'SELECT password_hash FROM credentials WHERE user_id = ? FOR SHARE',
    [userId],
  );
  if (!rows[0] || !(await verifyPasswordHash({ encodedHash: rows[0].password_hash, rawPassword: password }))) {
    throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
  }
  return true;
}
