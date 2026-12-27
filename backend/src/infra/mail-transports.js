/**
 * The two adapters that produce real messages: SMTP delivery, and the Development/UAT file sink.
 * Neither ever falls back to the other, and neither logs a recipient, token or link.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMailMessage } from './mail-messages.js';
import { buildMime, sendSmtpMail } from './smtp-client.js';

/**
 * Mailpit is a mailbox on this computer for development: plain SMTP, fixed to the loopback address,
 * so no message and no credential can leave the machine.
 */
export function createMailpitMailer({ config, logger, send }) {
  if (!['development', 'test'].includes(config.APP_ENV)) throw new Error('Mailpit is forbidden outside development/test');
  return createSmtpMailer({
    config: {
      ...config,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: config.MAILPIT_SMTP_PORT,
      SMTP_SECURITY: 'none',
      SMTP_USER: undefined,
      SMTP_PASSWORD: undefined,
    },
    logger,
    attempts: 1,
    ...(send && { send }),
  });
}

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function composeFor(config, kind, { toEmail, oneTimeToken, expiresAt }) {
  const message = buildMailMessage(kind, { publicAppUrl: config.PUBLIC_APP_URL, token: oneTimeToken, expiresAt });
  const from = config.MAIL_FROM_ADDRESS ?? 'no-reply@learnloop.invalid';
  const mime = buildMime({ from, fromName: config.MAIL_FROM_NAME, to: toEmail, ...message });
  return { from, mime, message };
}

export function createSmtpMailer({ config, logger, send = sendSmtpMail, attempts = 2, retryDelayMs = 500 }) {
  async function dispatch(kind, payload) {
    const { from, mime } = composeFor(config, kind, payload);
    for (let attempt = 1; ; attempt += 1) {
      try {
        await send({
          host: config.SMTP_HOST,
          port: config.SMTP_PORT,
          security: config.SMTP_SECURITY,
          username: config.SMTP_USER,
          password: config.SMTP_PASSWORD,
          timeoutMs: config.SMTP_TIMEOUT_MS,
          from,
          to: payload.toEmail,
          mime,
        });
        logger?.info('Mail accepted by the SMTP server', { kind, publicActionRef: payload.publicActionRef ?? null, attempts: attempt });
        return Object.freeze({ accepted: true, mode: 'smtp' });
      } catch (error) {
        if (error?.retryable && attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
          continue;
        }
        logger?.warn('Mail delivery failed', { kind, reason: error?.code ?? 'SMTP_UNKNOWN', replyCode: error?.replyCode ?? null, attempts: attempt });
        throw error;
      }
    }
  }
  return Object.freeze({
    mode: 'smtp',
    // Reset and resend answer before delivery finishes, so their timing does not reveal whether an account exists.
    deliversInBackground: true,
    sendVerificationEmail: (payload) => dispatch('email_verification', payload),
    sendPasswordResetEmail: (payload) => dispatch('password_reset', payload),
    sendPasswordChangedEmail: (payload) => dispatch('password_changed', payload),
  });
}

/** Restricts a directory to the current operating system account; throws if that cannot be done. */
function restrictToCurrentUser(directory) {
  if (process.platform !== 'win32') {
    chmodSync(directory, 0o700);
    return;
  }
  const account = [process.env.USERDOMAIN, process.env.USERNAME].filter(Boolean).join('\\');
  if (!account) throw new Error('Cannot determine the Windows account for the mail sink ACL');
  execFileSync('icacls', [directory, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`], { stdio: 'ignore' });
}

export function createFileSinkMailer({ config, logger, restrict = restrictToCurrentUser }) {
  if (!['development', 'test'].includes(config.APP_ENV)) throw new Error('The file mail sink is forbidden outside development/test');
  if (!config.MAIL_SINK_DIR) throw new Error('MAIL_SINK_DIR is required for the file mail sink');
  const directory = path.resolve(config.MAIL_SINK_DIR);
  const inside = (parent, child) => {
    const relative = path.relative(parent, child);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  if (inside(path.resolve(REPOSITORY_ROOT), directory)) throw new Error('MAIL_SINK_DIR must be outside the repository');
  mkdirSync(directory, { recursive: true });
  if (inside(realpathSync(REPOSITORY_ROOT), realpathSync(directory))) throw new Error('MAIL_SINK_DIR must be outside the repository');
  restrict(directory);

  async function dispatch(kind, payload) {
    const { mime } = composeFor(config, kind, payload);
    const file = path.join(directory, `${new Date().toISOString().replace(/[:.]/gu, '-')}-${kind}-${randomUUID().slice(0, 8)}.eml`);
    writeFileSync(file, mime, { mode: 0o600, flag: 'wx' });
    logger?.info('Mail written to the development file sink', { kind, publicActionRef: payload.publicActionRef ?? null });
    return Object.freeze({ accepted: true, mode: 'file_sink' });
  }
  return Object.freeze({
    mode: 'file_sink',
    sendVerificationEmail: (payload) => dispatch('email_verification', payload),
    sendPasswordResetEmail: (payload) => dispatch('password_reset', payload),
    sendPasswordChangedEmail: (payload) => dispatch('password_changed', payload),
  });
}
