import assert from 'node:assert/strict';
import test from 'node:test';

import { parseEnv } from '../../src/config/env.js';
import { createMailpitMailer } from '../../src/infra/mail-transports.js';
import { SmtpError } from '../../src/infra/smtp-client.js';
import { createAuthService } from '../../src/modules/identity/auth.service.js';
import { createMailDispatcher, MAX_ATTEMPTS, RETRY_DELAYS_MS } from '../../src/modules/identity/mail-dispatcher.js';

const NOW = new Date('2026-12-24T03:00:00.000Z');

// MOCK ONLY: an in-memory queue with the repository's contract; the SQL itself is covered end to end.
function memoryQueue(messages) {
  const finished = [];
  return {
    finished,
    claimNext: async () => messages.shift() ?? null,
    finish: async (result) => { finished.push(result); },
  };
}

const message = (over = {}) => ({ id: 1, kind: 'email_verification', attempts: 1, emailNormalized: 'a@example.test', userPublicId: 'u-1', ...over });

function setup({ messages, send = async () => {}, issued = true }) {
  const tokens = [];
  const sent = [];
  const issue = async (request) => { tokens.push(request); return { issued }; };
  const outbox = memoryQueue(messages);
  const dispatcher = createMailDispatcher({
    outbox,
    authRepository: { resendEmailVerification: issue, issuePasswordResetToken: issue },
    mailer: {
      sendVerificationEmail: async (payload) => { sent.push(payload); await send(payload); },
      sendPasswordResetEmail: async (payload) => { sent.push(payload); await send(payload); },
    },
    now: () => NOW,
  });
  return { dispatcher, outbox, tokens, sent };
}

test('a queued message is sent with a fresh token and only its hash is stored', async () => {
  const { dispatcher, outbox, tokens, sent } = setup({ messages: [message(), message({ id: 2 })] });
  await dispatcher.kick();
  assert.deepEqual(outbox.finished.map((row) => row.status), ['sent', 'sent']);
  assert.equal(tokens[0].audit, false);
  assert.ok(Buffer.isBuffer(tokens[0].tokenHash));
  assert.equal(JSON.stringify(tokens[0]).includes(sent[0].oneTimeToken), false);
  assert.notEqual(sent[0].oneTimeToken, sent[1].oneTimeToken);
});

test('a message for an account that is no longer eligible is cancelled, not sent', async () => {
  const { dispatcher, outbox, sent } = setup({ messages: [message()], issued: false });
  await dispatcher.kick();
  assert.equal(outbox.finished[0].status, 'cancelled');
  assert.equal(sent.length, 0);
});

test('a temporary failure waits longer each time and stops after the last attempt', async () => {
  const down = async () => { throw new SmtpError('SMTP_CONNECTION', { retryable: true }); };
  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts += 1) {
    const { dispatcher, outbox } = setup({ messages: [message({ attempts })], send: down });
    await dispatcher.kick();
    const [result] = outbox.finished;
    if (attempts < MAX_ATTEMPTS) {
      assert.equal(result.status, 'pending');
      assert.equal(result.nextAttemptAt.getTime() - NOW.getTime(), RETRY_DELAYS_MS[attempts - 1]);
    } else {
      assert.equal(result.status, 'failed');
      assert.equal(result.errorCode, 'SMTP_CONNECTION');
    }
  }
});

test('a permanent refusal is not retried', async () => {
  const { dispatcher, outbox } = setup({ messages: [message()], send: async () => { throw new SmtpError('SMTP_REJECTED', { replyCode: 550 }); } });
  await dispatcher.kick();
  assert.equal(outbox.finished[0].status, 'failed');
});

test('stop waits for the message being sent and takes no other', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const messages = [message(), message({ id: 2 })];
  const { dispatcher, outbox } = setup({ messages, send: () => held });
  void dispatcher.kick();
  await new Promise((resolve) => setImmediate(resolve));
  const stopping = dispatcher.stop();
  release();
  await stopping;
  assert.deepEqual(outbox.finished.map((row) => row.id), [1]);
});

test('with a queue, registration and the neutral requests return without contacting the mail server', async () => {
  const queued = [];
  let sends = 0;
  const service = createAuthService({
    config: {},
    jwtService: {},
    mailer: { mode: 'smtp', sendVerificationEmail: async () => { sends += 1; }, sendPasswordResetEmail: async () => { sends += 1; } },
    outbox: {
      enqueueInTransaction: async (_tx, row) => queued.push(row.kind),
      enqueueByEmail: async ({ kind }) => { queued.push(kind); return { queued: true }; },
    },
    dispatcher: { kick: async () => {} },
    authRepository: {
      registerLearner: async ({ afterInsert, publicId, emailNormalized, displayName }) => {
        await afterInsert({}, { userId: 7 });
        return { publicId, emailNormalized, displayName, status: 'pending_verification' };
      },
    },
  });
  const result = await service.register({ payload: { email: 'q@example.test', password: 'Mot-mat-khau-rat-dai-2026', displayName: 'Hàng Đợi' } });
  assert.equal(result.verificationEmail, 'queued');
  assert.deepEqual(await service.resendEmailVerification({ payload: { email: 'q@example.test' } }), { accepted: true });
  assert.deepEqual(await service.requestPasswordReset({ payload: { email: 'q@example.test' } }), { accepted: true });
  assert.deepEqual(queued, ['email_verification', 'email_verification', 'password_reset']);
  assert.equal(sends, 0);
});

test('Mailpit is fixed to the loopback address, without credentials, and refused outside development', async () => {
  const calls = [];
  const config = { APP_ENV: 'development', MAILPIT_SMTP_PORT: 1025, SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u', SMTP_PASSWORD: 'p', PUBLIC_APP_URL: 'http://127.0.0.1:5173', SMTP_TIMEOUT_MS: 1000 };
  const mailer = createMailpitMailer({ config, send: async (options) => { calls.push(options); } });
  await mailer.sendVerificationEmail({ toEmail: 'a@example.test', oneTimeToken: 't', expiresAt: new Date() });
  assert.equal(calls[0].host, '127.0.0.1');
  assert.equal(calls[0].port, 1025);
  assert.equal(calls[0].username, undefined);
  assert.equal(calls[0].password, undefined);
  assert.throws(() => createMailpitMailer({ config: { ...config, APP_ENV: 'production' } }), /forbidden/u);
  const env = {
    NODE_ENV: 'development', APP_ENV: 'development', PORT: '3000', TRUST_PROXY: 'false', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
    MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3306', MYSQL_USER: 'app', MYSQL_PASSWORD: 'x', MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_SSL_CA: 'ca.pem', MYSQL_TLS_SERVER_NAME: 'db.local', JWT_SIGNING_SECRET: Buffer.alloc(32, 7).toString('base64url'),
    MAIL_TRANSPORT_MODE: 'mailpit', PUBLIC_APP_URL: 'http://127.0.0.1:5173',
  };
  assert.equal(parseEnv(env).MAILPIT_SMTP_PORT, 1025);
  assert.throws(() => parseEnv({ ...env, NODE_ENV: 'production', APP_ENV: 'production', COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'https://app.example.com', PUBLIC_APP_URL: 'https://app.example.com' }), /mailpit mailer is forbidden/u);
});
