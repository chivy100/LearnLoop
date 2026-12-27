import { AppError } from '../shared/errors/app-error.js';

/**
 * Mailer Port interface & safe non-vendor adapters.
 * Never logs raw verification/reset tokens (redacts link tokens on emission).
 */
export function createDisabledMailer() {
  return Object.freeze({
    mode: 'disabled',
    async sendVerificationEmail() {
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Mail transport is disabled in current environment configuration',
      });
    },
    async sendPasswordResetEmail() {
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Mail transport is disabled in current environment configuration',
      });
    },
    async sendPasswordChangedEmail() {
      throw new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Mail transport is disabled in current environment configuration',
      });
    },
  });
}

export function createInMemoryTestMailer({ logger, testDeliverySink = null } = {}) {
  const outbox = [];
  const deliverySink = [];

  async function dispatch(kind, { toEmail, publicActionRef, oneTimeToken = null, redactedTokenPreview = '[REDACTED]' }) {
    // Outbox & logger remain strictly redacted: raw one-time tokens NEVER appear in logs or outbox metadata.
    const safeEntry = Object.freeze({
      kind,
      toEmail,
      publicActionRef: publicActionRef || null,
      tokenLogged: redactedTokenPreview,
    });

    const hasToken = typeof oneTimeToken === 'string' && oneTimeToken.length > 0;
    const deliveryRecord = hasToken
      ? Object.freeze({
          kind,
          toEmail,
          publicActionRef: publicActionRef || null,
          oneTimeToken,
        })
      : null;

    if (deliveryRecord && typeof testDeliverySink === 'function') {
      await testDeliverySink(deliveryRecord);
    }

    outbox.push(safeEntry);
    if (deliveryRecord) {
      deliverySink.push(deliveryRecord);
    }

    // Never log raw recipient email PII or one-time tokens; keep only operational metadata and redacted marker.
    logger?.info('Dispatched mock email event', {
      kind,
      publicActionRef: safeEntry.publicActionRef,
      tokenLogged: redactedTokenPreview,
    });
    return Object.freeze({ accepted: true, mode: 'console_mock' });
  }

  return Object.freeze({
    mode: 'console_mock',
    getOutbox: () => Object.freeze([...outbox]),
    getDeliverySinkForTest: () => Object.freeze([...deliverySink]),
    consumeLatestTokenForEmailForTest(email, kind = undefined) {
      for (let i = deliverySink.length - 1; i >= 0; i -= 1) {
        const rec = deliverySink[i];
        if (rec.toEmail === email && (kind === undefined || rec.kind === kind)) {
          return rec.oneTimeToken;
        }
      }
      return null;
    },
    sendVerificationEmail: (msg) => dispatch('email_verification', msg),
    sendPasswordResetEmail: (msg) => dispatch('password_reset', msg),
    sendPasswordChangedEmail: (msg) => dispatch('password_changed', msg),
  });
}
