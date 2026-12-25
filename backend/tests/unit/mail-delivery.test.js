import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseEnv } from '../../src/config/env.js';
import { buildMailMessage } from '../../src/infra/mail-messages.js';
import { createFileSinkMailer, createSmtpMailer } from '../../src/infra/mail-transports.js';
import { buildMime, sendSmtpMail } from '../../src/infra/smtp-client.js';

// MOCK SMTP ONLY: an in-process server on 127.0.0.1. No message leaves this machine.
async function fakeSmtp({ rcpt = '250 ok', data = '250 queued', silent = false, greeting = '220 fake ready', auth = '235 ok', extensions = ['AUTH PLAIN LOGIN'] } = {}) {
  const log = { commands: [], messages: [], connections: 0 };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    log.connections += 1;
    sockets.add(socket);
    socket.on('error', () => {});
    if (silent) return;
    let buffer = '';
    let body = null;
    socket.write(`${greeting}\r\n`);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (body !== null) {
          if (line === '.') { log.messages.push(body.join('\n')); body = null; if (data) socket.write(`${data}\r\n`); else socket.destroy(); }
          else body.push(line);
          continue;
        }
        log.commands.push(line.split(' ')[0]);
        if (line.startsWith('EHLO')) socket.write(['fake', ...extensions].map((x, i, all) => `250${i === all.length - 1 ? ' ' : '-'}${x}`).join('\r\n') + '\r\n');
        else if (line.startsWith('AUTH')) socket.write(`${auth}\r\n`);
        else if (line.startsWith('RCPT')) socket.write(`${rcpt}\r\n`);
        else if (line === 'DATA') { body = []; socket.write('354 go\r\n'); }
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { log, port: server.address().port, close: () => { for (const s of sockets) s.destroy(); return new Promise((resolve) => server.close(resolve)); } };
}

const smtpConfig = (port, over = {}) => ({
  SMTP_HOST: '127.0.0.1', SMTP_PORT: port, SMTP_SECURITY: 'none', SMTP_USER: 'u', SMTP_PASSWORD: 'p-secret', SMTP_TIMEOUT_MS: 500,
  MAIL_FROM_ADDRESS: 'no-reply@example.com', MAIL_FROM_NAME: 'LearnLoop', PUBLIC_APP_URL: 'https://app.example.com/', ...over,
});
const payload = { toEmail: 'person@example.com', oneTimeToken: 'tok_ABC-123', publicActionRef: 'req-1', expiresAt: new Date(Date.now() + 30 * 60_000) };
const spyLogger = () => { const lines = []; return { lines, info: (...a) => lines.push(a), warn: (...a) => lines.push(a) }; };
const decodeParts = (mime) => [...mime.replace(/\r\n/g, '\n').matchAll(/base64\n\n([A-Za-z0-9+/=\n]+)/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8'));

test('messages are Vietnamese, link to the public address and state the lifetime and single use', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const verify = buildMailMessage('email_verification', { publicAppUrl: 'https://app.example.com/', token: 'a b', expiresAt: new Date('2026-01-02T00:00:00Z'), now });
  assert.equal(verify.link, 'https://app.example.com/verify-email?token=a+b');
  assert.match(verify.text, /24 giờ.*một lần/u);
  const reset = buildMailMessage('password_reset', { publicAppUrl: 'https://app.example.com', token: 't', expiresAt: new Date('2026-01-01T00:30:00Z'), now });
  assert.equal(reset.link, 'https://app.example.com/reset-password?token=t');
  assert.match(reset.text, /30 phút/u);
});

test('MIME building refuses header injection and unsafe addresses', () => {
  const base = { from: 'a@example.com', fromName: 'L', to: 'b@example.com', subject: 's', text: 't', html: 'h' };
  assert.throws(() => buildMime({ ...base, to: 'b@example.com>\r\nRCPT TO:<c@example.com' }), /SMTP_INVALID_ADDRESS/);
  assert.throws(() => buildMime({ ...base, subject: 'x\r\nBcc: c@example.com' }), /SMTP_INVALID_HEADER/);
});

test('SMTP mailer delivers once with authentication and logs no recipient, token or password', async (t) => {
  const smtp = await fakeSmtp(); t.after(smtp.close);
  const logger = spyLogger();
  const mailer = createSmtpMailer({ config: smtpConfig(smtp.port), logger });
  assert.equal(mailer.deliversInBackground, true);
  await mailer.sendPasswordResetEmail(payload);
  assert.deepEqual(smtp.log.commands, ['EHLO', 'AUTH', 'MAIL', 'RCPT', 'DATA', 'QUIT'].slice(0, smtp.log.commands.length));
  assert.equal(smtp.log.messages.length, 1);
  assert.match(decodeParts(smtp.log.messages[0])[0], /https:\/\/app\.example\.com\/reset-password\?token=tok_ABC-123/);
  assert.doesNotMatch(JSON.stringify(logger.lines), /person@example|tok_ABC|p-secret/);
});

test('SMTP mailer retries a temporary rejection once and never retries a permanent one', async (t) => {
  const temporary = await fakeSmtp({ rcpt: '451 try later' }); t.after(temporary.close);
  const permanent = await fakeSmtp({ rcpt: '550 no such user person@example.com' }); t.after(permanent.close);
  const logger = spyLogger();
  await assert.rejects(createSmtpMailer({ config: smtpConfig(temporary.port), logger, retryDelayMs: 1 }).sendVerificationEmail(payload), { code: 'SMTP_REJECTED', replyCode: 451 });
  await assert.rejects(createSmtpMailer({ config: smtpConfig(permanent.port), logger, retryDelayMs: 1 }).sendVerificationEmail(payload), { replyCode: 550 });
  assert.equal(temporary.log.connections, 2);
  assert.equal(permanent.log.connections, 1);
  assert.doesNotMatch(JSON.stringify(logger.lines), /person@example/);
});

test('SMTP timeout is bounded, and a message already transmitted is never sent again', async (t) => {
  const silent = await fakeSmtp({ silent: true }); t.after(silent.close);
  const dropsAfterData = await fakeSmtp({ data: null }); t.after(dropsAfterData.close);
  const started = Date.now();
  await assert.rejects(createSmtpMailer({ config: smtpConfig(silent.port, { SMTP_TIMEOUT_MS: 200 }), attempts: 1 }).sendVerificationEmail(payload), { code: 'SMTP_TIMEOUT' });
  assert.ok(Date.now() - started < 2000);
  await assert.rejects(createSmtpMailer({ config: smtpConfig(dropsAfterData.port), retryDelayMs: 1 }).sendVerificationEmail(payload), { retryable: false });
  assert.equal(dropsAfterData.log.messages.length, 1);
});

test('wrong credentials, provider rate limit and an unreachable server are failures, never success', async (t) => {
  const wrong = await fakeSmtp({ auth: '535 bad credentials for u' }); t.after(wrong.close);
  const limited = await fakeSmtp({ greeting: '421 too many messages' }); t.after(limited.close);
  const gone = await fakeSmtp(); await gone.close();
  const logger = spyLogger();
  const send = (port) => createSmtpMailer({ config: smtpConfig(port), logger, retryDelayMs: 1 }).sendVerificationEmail(payload);
  await assert.rejects(send(wrong.port), { code: 'SMTP_AUTH', replyCode: 535, retryable: false });
  await assert.rejects(send(limited.port), { code: 'SMTP_GREETING', replyCode: 421 });
  await assert.rejects(send(gone.port), { code: 'SMTP_CONNECTION' });
  assert.equal(wrong.log.connections, 1);
  assert.equal(wrong.log.messages.length, 0);
  assert.equal(limited.log.connections, 2);
  assert.doesNotMatch(JSON.stringify(logger.lines), /person@example|p-secret|bad credentials/);
});

test('STARTTLS is mandatory: no credentials or message go to a server that does not offer it', async (t) => {
  const plain = await fakeSmtp(); t.after(plain.close);
  await assert.rejects(sendSmtpMail({ host: '127.0.0.1', port: plain.port, security: 'starttls', username: 'u', password: 'p', from: 'a@example.com', to: 'b@example.com', mime: 'x' }), { code: 'SMTP_TLS_UNAVAILABLE' });
  assert.deepEqual(plain.log.commands, ['EHLO']);
});

test('file sink writes outside the repository after restricting the folder, and refuses other targets', async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'll-sink-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const restricted = [];
  const config = { APP_ENV: 'development', MAIL_SINK_DIR: directory, PUBLIC_APP_URL: 'http://127.0.0.1:5173', MAIL_FROM_NAME: 'LearnLoop' };
  const logger = spyLogger();
  await createFileSinkMailer({ config, logger, restrict: (dir) => restricted.push(dir) }).sendVerificationEmail(payload);
  assert.deepEqual(restricted, [path.resolve(directory)]);
  const [file] = readdirSync(directory);
  assert.match(decodeParts(readFileSync(path.join(directory, file), 'utf8'))[0], /verify-email\?token=tok_ABC-123/);
  assert.doesNotMatch(JSON.stringify(logger.lines), /person@example|tok_ABC|token=/);
  const repository = fileURLToPath(new URL('../../../', import.meta.url));
  assert.throws(() => createFileSinkMailer({ config: { ...config, MAIL_SINK_DIR: path.join(repository, 'tmp-sink') } }), /outside the repository/);
  assert.throws(() => createFileSinkMailer({ config: { ...config, APP_ENV: 'production' } }), /forbidden/);
});

test('configuration: sinks are refused when deployed, SMTP needs sender and public link, loopback links need opt-in', () => {
  const base = {
    NODE_ENV: 'development', APP_ENV: 'development', PORT: '3000', TRUST_PROXY: 'false', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
    MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '3306', MYSQL_USER: 'app', MYSQL_PASSWORD: 'x', MYSQL_DATABASE: 'learnloop_dev',
    MYSQL_SSL_CA: 'ca.pem', MYSQL_TLS_SERVER_NAME: 'db.local', JWT_SIGNING_SECRET: Buffer.alloc(32, 7).toString('base64url'),
  };
  const errorsFor = (over) => { try { parseEnv({ ...base, ...over }); return ''; } catch (error) { return error.message; } };
  const deployed = { NODE_ENV: 'production', APP_ENV: 'production', COOKIE_SECURE: 'true', CORS_ALLOWED_ORIGINS: 'https://app.example.com' };
  const smtp = { MAIL_TRANSPORT_MODE: 'smtp', SMTP_HOST: 'smtp.example.com', MAIL_FROM_ADDRESS: 'no-reply@example.com', PUBLIC_APP_URL: 'https://app.example.com' };
  for (const mode of ['file_sink', 'console_mock']) assert.match(errorsFor({ ...deployed, MAIL_TRANSPORT_MODE: mode }), new RegExp(`${mode} mailer is forbidden`));
  assert.match(errorsFor({ MAIL_TRANSPORT_MODE: 'file_sink' }), /MAIL_SINK_DIR is required/);
  assert.match(errorsFor({ MAIL_TRANSPORT_MODE: 'smtp' }), /SMTP_HOST is required.*PUBLIC_APP_URL is required/);
  assert.match(errorsFor({ ...deployed, ...smtp, PUBLIC_APP_URL: 'http://localhost:5173' }), /public https/);
  assert.match(errorsFor({ ...smtp, PUBLIC_APP_URL: 'http://localhost:5173' }), /would not open for the recipient/);
  assert.equal(errorsFor({ ...smtp, PUBLIC_APP_URL: 'http://localhost:5173', MAIL_ALLOW_LOOPBACK_LINKS: 'true' }), '');
  assert.match(errorsFor({ ...smtp, SMTP_USER: 'only-user' }), /set together/);
  assert.equal(parseEnv({ ...base, ...smtp }).SMTP_PORT, 587);
});
