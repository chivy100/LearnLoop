import { createHmac } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error.js';

/**
 * Keyed pseudonym of a feedback sender. The runtime account cannot read the real
 * identity linkage; it recognises a sender's own feedback through this value instead.
 * Fails closed when the key is not configured.
 */
export function createSenderRefFactory(key) {
  return function senderRef(userId) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(key)) {
      throw new AppError({
        statusCode: 503,
        code: 'SUPPORT_PSEUDONYM_KEY_NOT_CONFIGURED',
        message: 'Restricted feedback is not available on this deployment',
      });
    }
    return createHmac('sha256', Buffer.from(key, 'base64url')).update(`feedback-sender:${userId}`).digest();
  };
}
