import { sendSuccess } from '../../http/error-handler.js';
import { notificationListQuery } from './notification.schemas.js';

export function createNotificationController({ notificationService, now = () => new Date() }) {
  const send = (req, res, data, extra = {}) => sendSuccess(res, { data, ...extra, requestId: req.requestId, now });
  return Object.freeze({
    async list(req, res) {
      const { limit, before = null, unread } = notificationListQuery.parse(req.query);
      const { items, pagination } = await notificationService.list({ authContext: req.auth, limit, before, unreadOnly: unread === 'true' });
      return send(req, res, items, { pagination });
    },
    async summary(req, res) {
      return send(req, res, await notificationService.summary({ authContext: req.auth }));
    },
    async markRead(req, res) {
      return send(req, res, await notificationService.markRead({ authContext: req.auth, ...req.body }));
    },
  });
}
