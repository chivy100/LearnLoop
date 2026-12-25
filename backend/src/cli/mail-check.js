/**
 * Sends one test message with the SMTP settings in the environment. No database is touched.
 * Usage: npm run mail:check -- you@example.com
 */
import { buildMime, sendSmtpMail } from '../infra/smtp-client.js';

const env = process.env;
const to = process.argv[2];
// Mailpit mode sends to the mailbox on this computer only, without credentials.
const mailpit = env.MAIL_TRANSPORT_MODE === 'mailpit';
const from = env.MAIL_FROM_ADDRESS || (mailpit ? 'no-reply@learnloop.invalid' : undefined);
const missing = mailpit ? [] : ['SMTP_HOST', 'MAIL_FROM_ADDRESS'].filter((name) => !env[name]);
if (!to || missing.length) {
  console.error(missing.length ? `Missing settings: ${missing.join(', ')}` : 'Usage: npm run mail:check -- <recipient>');
  process.exit(2);
}
const security = env.SMTP_SECURITY === 'tls' ? 'tls' : 'starttls';
try {
  const mime = buildMime({
    from, fromName: env.MAIL_FROM_NAME || 'LearnLoop', to,
    subject: 'LearnLoop: thư kiểm tra SMTP',
    text: 'Đây là thư kiểm tra cấu hình gửi email của LearnLoop.',
    html: '<p>Đây là thư kiểm tra cấu hình gửi email của LearnLoop.</p>',
  });
  await sendSmtpMail({
    ...(mailpit
      ? { host: '127.0.0.1', port: Number(env.MAILPIT_SMTP_PORT || 1025), security: 'none' }
      : { host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), security, username: env.SMTP_USER, password: env.SMTP_PASSWORD }),
    timeoutMs: Number(env.SMTP_TIMEOUT_MS || 10_000), from, to, mime,
  });
  console.log(mailpit
    ? 'Received by Mailpit on this computer (http://127.0.0.1:8025). No message was sent to a real mailbox.'
    : 'Accepted by the SMTP server. Delivery is confirmed only when the message reaches the mailbox.');
} catch (error) {
  console.error(`Failed: ${error.code ?? 'SMTP_UNKNOWN'}${error.replyCode ? ` (reply ${error.replyCode})` : ''}`);
  process.exitCode = 1;
}
