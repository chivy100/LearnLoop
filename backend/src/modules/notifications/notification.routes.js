import express from 'express';
import { DEFAULT_JSON_BODY_LIMIT_BYTES } from '../../config/env.js';
import { jsonParseErrorMapper, requireJsonContentType } from '../../http/error-handler.js';
import { validate } from '../../http/middleware/validate.js';
import { createNotificationController } from './notification.controller.js';
import { notificationReadRequest } from './notification.schemas.js';

/** `/api/v1/me/notifications`: the signed-in person's own notices. */
export function createNotificationRouter({ notificationService, authenticateMiddleware, jsonBodyLimit = DEFAULT_JSON_BODY_LIMIT_BYTES, now = () => new Date() } = {}) {
  if (!notificationService || typeof authenticateMiddleware !== 'function') throw new Error('Notification routes require the service and authentication');
  const router = express.Router();
  const controller = createNotificationController({ notificationService, now });

  router.get('/', authenticateMiddleware, controller.list);
  router.get('/summary', authenticateMiddleware, controller.summary);
  router.post(
    '/read',
    authenticateMiddleware,
    requireJsonContentType,
    express.json({ limit: jsonBodyLimit, strict: true }),
    jsonParseErrorMapper,
    validate({ body: notificationReadRequest }),
    controller.markRead,
  );
  return router;
}
