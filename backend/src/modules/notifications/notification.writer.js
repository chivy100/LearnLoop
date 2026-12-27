import { NOTIFICATION_EVENTS } from './notification.catalog.js';
import { createNotificationRepository } from './notification.repository.js';

const MAX_TEXT = 300;
const isShortText = (value) => typeof value === 'string' && [...value].length <= MAX_TEXT;

function checkedParams(event, params) {
  const allowed = NOTIFICATION_EVENTS[event]?.params;
  if (!allowed) throw new Error(`Unknown notification event: ${String(event)}`);
  for (const [key, value] of Object.entries(params)) {
    const fine = allowed.includes(key) && (value === null || isShortText(value) || (Array.isArray(value) && value.length <= 10 && value.every(isShortText)));
    if (!fine) throw new Error(`Notification ${event} cannot carry "${key}"`);
  }
  return params;
}

/**
 * Writes notices inside the caller's transaction: the event and its notice are kept or undone together.
 * The person who did it is never told about their own act.
 */
export function createNotificationWriter({ repository = createNotificationRepository() } = {}) {
  return Object.freeze({
    /** Takes back a notice whose subject the recipient may no longer open. */
    async withdraw(tx, { event, to, organizationId = null, subjectRef }) {
      checkedParams(event, {});
      if (to === null || to === undefined || subjectRef === null || subjectRef === undefined) return;
      await repository.deleteForSubject(tx, { userId: String(to), organizationId, event, subjectRef: String(subjectRef) });
    },

    async notify(tx, { event, to, actorUserId = null, organizationId = null, subjectRef = null, params = {} }) {
      const safeParams = checkedParams(event, params);
      const recipients = [...new Set([].concat(to ?? []).filter((id) => id !== null && id !== undefined).map(String))]
        .filter((id) => id !== String(actorUserId));
      if (recipients.length === 0) return 0;
      const subject = subjectRef === null ? null : String(subjectRef);
      const told = NOTIFICATION_EVENTS[event].once
        ? new Set(await repository.findUsersWithUnread(tx, { userIds: recipients, event, subjectRef: subject }))
        : new Set();
      const userIds = recipients.filter((id) => !told.has(id));
      if (userIds.length === 0) return 0;
      return repository.insertForUsers(tx, { userIds, organizationId, event, subjectRef: subject, params: safeParams });
    },
  });
}
