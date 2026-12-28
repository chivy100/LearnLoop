import { AppError } from '../../shared/errors/app-error.js';
import { NOTIFICATION_EVENTS } from './notification.catalog.js';
import { createNotificationRepository } from './notification.repository.js';

function toDto(row) {
  const params = typeof row.params === 'string' ? JSON.parse(row.params) : row.params ?? {};
  return Object.freeze({
    id: String(row.id),
    event: row.event,
    params,
    organization: row.organizationPublicId ? { publicId: row.organizationPublicId, name: row.organizationName } : null,
    createdAt: row.createdAt,
    read: row.readAt !== null,
  });
}

/** A person's own notices. Every query is bound to the signed-in account. */
export function createNotificationService({ dbGateway, senderRef = null, repository = createNotificationRepository() } = {}) {
  if (typeof dbGateway?.withConnection !== 'function' || typeof dbGateway?.withTransaction !== 'function') throw new Error('Notifications require DbGateway');

  function owner(authContext) {
    if (!authContext?.userId) throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication required' });
    return authContext.userId;
  }

  // Without the pseudonym key this deployment holds no restricted feedback, so there is nothing to count.
  function ownSenderRef(userId) {
    try {
      return senderRef?.(userId) ?? null;
    } catch (error) {
      if (error?.code === 'SUPPORT_PSEUDONYM_KEY_NOT_CONFIGURED') return null;
      throw error;
    }
  }

  async function readSummary(tx, userId) {
    const unread = await repository.countUnread(tx, userId);
    const ref = ownSenderRef(userId);
    return {
      unread: unread.total,
      latestUnreadId: unread.latestId,
      feedbackUpdates: ref === null ? 0 : await repository.countFeedbackUpdates(tx, ref),
      casesWaiting: await repository.countCasesWaiting(tx, userId),
      sentFeedback: ref === null ? false : await repository.hasSentFeedback(tx, ref),
      proposalOrganizations: await repository.listOwnedProposalOrganizations(tx, userId),
    };
  }

  return Object.freeze({
    async summary({ authContext }) {
      const userId = owner(authContext);
      return dbGateway.withConnection((tx) => readSummary(tx, userId));
    },

    async list({ authContext, limit = 20, before = null, unreadOnly = false }) {
      const userId = owner(authContext);
      const rows = await dbGateway.withConnection((tx) => repository.list(tx, { userId, beforeId: before, unreadOnly, limit }));
      const items = rows.slice(0, limit).filter((row) => Object.hasOwn(NOTIFICATION_EVENTS, row.event)).map(toDto);
      const hasMore = rows.length > limit;
      return { items, pagination: { limit, hasMore, nextBefore: hasMore ? String(rows[limit - 1].id) : null } };
    },

    async markRead({ authContext, ids = null, upToId = null }) {
      const userId = owner(authContext);
      return dbGateway.withTransaction(async (tx) => {
        await repository.markRead(tx, { userId, ids, upToId });
        await repository.deleteOld(tx, userId);
        return readSummary(tx, userId);
      });
    },
  });
}
