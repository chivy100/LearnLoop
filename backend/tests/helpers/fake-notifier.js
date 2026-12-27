import { createNotificationWriter } from '../../src/modules/notifications/notification.writer.js';

/** The real writer with its checks, kept in memory: a test reads what was sent and to whom. */
export function createFakeNotifier() {
  const sent = [];
  const withdrawn = [];
  const writer = createNotificationWriter({
    repository: {
      async findUsersWithUnread(_tx, { event, subjectRef }) {
        return sent.filter((notice) => notice.event === event && notice.subjectRef === subjectRef).flatMap((notice) => notice.userIds);
      },
      async insertForUsers(_tx, notice) { sent.push(notice); return notice.userIds.length; },
      async deleteForSubject(_tx, notice) { withdrawn.push(notice); },
    },
  });
  return { ...writer, sent, withdrawn, events: () => sent.map((notice) => [notice.event, ...notice.userIds]) };
}
