import { AppError } from '../../shared/errors/app-error.js';
import { createAccountLifecycleRepository } from './account-lifecycle.repository.js';
import { verifyPasswordHash } from './password.service.js';

const defaultAccountLifecycleRepository = createAccountLifecycleRepository();

/**
 * Verify an administrative password step-up after the user row is locked and within the caller's
 * transaction. The password is never logged or returned. Credentials are read under the same TX.
 */
export async function verifyTransactionalPasswordStepUp({
  tx,
  userId,
  password,
  repository = defaultAccountLifecycleRepository,
}) {
  if (
    !tx
    || (repository === defaultAccountLifecycleRepository && typeof tx.execute !== 'function')
    || typeof password !== 'string'
    || password.length === 0
  ) {
    throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
  }
  const passwordHash = await repository.findCredentialPasswordHashForShare(tx, userId);
  if (!passwordHash || !(await verifyPasswordHash({ encodedHash: passwordHash, rawPassword: password }))) {
    throw new AppError({ statusCode: 401, code: 'STEP_UP_REQUIRED', message: 'Password confirmation is required' });
  }
  return true;
}
