import { AppError } from '../../http/error-envelope.js';
import { parseContextualDismissalBody } from './contextual-dismissal.schemas.js';

export function createContextualDismissalService({ dbGateway } = {}) {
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
        await tx.execute(
          `INSERT INTO user_contextual_dismissals (user_id, context_key)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE dismissed_at = dismissed_at`,
          [authContext.userId, contextKey],
        );
      });
      return { contextKey };
    },
  });
}
