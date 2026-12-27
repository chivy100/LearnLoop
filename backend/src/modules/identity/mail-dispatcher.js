/**
 * Sends the queued emails outside the request that asked for them: bounded attempts, growing waits,
 * and a lease so that a message claimed by a stopped server is picked up again.
 */
import { generateOpaqueRefreshToken, hashOpaqueTokenSha256 } from '../../shared/security/opaque-token.js';

export const RETRY_DELAYS_MS = Object.freeze([30_000, 120_000, 600_000, 1_800_000]);
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const LEASE_MS = 120_000;
const TTL_MS = Object.freeze({ email_verification: 24 * 60 * 60 * 1000, password_reset: 30 * 60 * 1000 });

export function createMailDispatcher({ outbox, authRepository, mailer, logger = null, now = () => new Date(), intervalMs = 2000 }) {
  let timer = null;
  let running = null;
  let again = false;
  let stopped = false;

  // A new token for every attempt: none is ever stored in readable form, and the previous one stops working.
  async function issue(message, token, expiresAt) {
    const request = {
      emailNormalized: message.emailNormalized,
      tokenHash: hashOpaqueTokenSha256(token),
      expiresAt,
      requestId: null,
      now: now(),
      audit: false,
    };
    return message.kind === 'password_reset'
      ? authRepository.issuePasswordResetToken(request)
      : authRepository.resendEmailVerification(request);
  }

  async function deliver(message) {
    try {
      if (message.kind === 'password_changed') {
        // Nothing to confirm, so no token. A closed account no longer has a real address.
        if (!message.emailNormalized || message.userStatus === 'disabled_pseudonymized') {
          await outbox.finish({ id: message.id, status: 'cancelled', now: now() });
          return;
        }
        await mailer.sendPasswordChangedEmail({ toEmail: message.emailNormalized, publicActionRef: message.userPublicId });
        await outbox.finish({ id: message.id, status: 'sent', now: now() });
        return;
      }
      const token = generateOpaqueRefreshToken();
      const expiresAt = new Date(now().getTime() + TTL_MS[message.kind]);
      // The account may have been verified, suspended or closed since the message was queued.
      if (!message.emailNormalized || !(await issue(message, token, expiresAt)).issued) {
        await outbox.finish({ id: message.id, status: 'cancelled', now: now() });
        return;
      }
      const send = message.kind === 'password_reset' ? mailer.sendPasswordResetEmail : mailer.sendVerificationEmail;
      await send({
        toEmail: message.emailNormalized,
        publicActionRef: message.userPublicId,
        oneTimeToken: token,
        expiresAt,
        redactedTokenPreview: '[REDACTED]',
      });
      await outbox.finish({ id: message.id, status: 'sent', now: now() });
    } catch (error) {
      const errorCode = /^[A-Z_]{1,40}$/u.test(error?.code ?? '') ? error.code : 'MAIL_UNKNOWN';
      const retry = error?.retryable !== false && message.attempts < MAX_ATTEMPTS;
      await outbox.finish({
        id: message.id,
        status: retry ? 'pending' : 'failed',
        errorCode,
        nextAttemptAt: retry ? new Date(now().getTime() + RETRY_DELAYS_MS[message.attempts - 1]) : null,
        now: now(),
      });
      logger?.warn?.('Queued email not delivered', { kind: message.kind, reason: errorCode, attempts: message.attempts, willRetry: retry });
    }
  }

  async function drain() {
    do {
      again = false;
      for (let message = await outbox.claimNext({ now: now(), leaseMs: LEASE_MS }); message && !stopped;
        message = await outbox.claimNext({ now: now(), leaseMs: LEASE_MS })) {
        await deliver(message);
      }
    } while (again && !stopped);
  }

  /** Sends everything that is due. Calls made while it runs share that run. */
  function kick() {
    if (stopped) return Promise.resolve();
    if (running) { again = true; return running; }
    running = drain()
      .catch(() => logger?.error?.('Email queue could not be read', { incidentCode: 'MAIL_OUTBOX_UNAVAILABLE' }))
      .finally(() => { running = null; });
    return running;
  }

  return Object.freeze({
    kick,
    start() {
      stopped = false;
      timer ??= setInterval(kick, intervalMs);
      timer.unref?.();
      void kick();
    },
    /** Lets the message being sent finish, so it is not sent a second time after a restart. */
    async stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
      await running;
    },
  });
}
