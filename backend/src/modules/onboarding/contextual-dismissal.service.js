import { AppError } from '../../shared/errors/app-error.js';
import { parseContextualDismissalBody } from './contextual-dismissal.schemas.js';
import { createOnboardingRepository } from './onboarding.repository.js';

export function createContextualDismissalService({ dbGateway, repository = createOnboardingRepository() } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') {
    throw new Error('createContextualDismissalService requires a transaction-capable DbGateway');
  }

  return Object.freeze({
    async dismiss({ authContext, payload } = {}) {
      if (authContext?.userId === undefined || authContext?.userId === null) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      const { contextKey } = parseContextualDismissalBody(payload);
      await dbGateway.withTransaction(async (tx) => {
        await repository.insertSimpleContextualDismissalIfMissing(tx, authContext.userId, contextKey);
      });
      return { contextKey };
    },
  });
}
