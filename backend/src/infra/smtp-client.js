/**
 * Minimal SMTP submission client on node:net / node:tls (RFC 5321, STARTTLS RFC 3207, AUTH
 * PLAIN/LOGIN). It always verifies the server certificate and never sends credentials or a
 * message over an unencrypted connection when security is 'tls' or 'starttls'.
 * Errors carry a short code only: server replies can echo addresses, so they are never kept.
 */
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

const ADDRESS = /^[^\s<>(),;:"\\[\]@]+@[^\s<>(),;:"\\[\]@]+$/u;

export class SmtpError extends Error {
  constructor(code, { retryable = false, replyCode = null } = {}) {
    super(code);
    this.name = 'SmtpError';
    this.code = code;
    this.retryable = retryable;
    this.replyCode = replyCode;
  }
}

const encodeWord = (value) => (/^[\x20-\x7e]*$/u.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`);
const base64Body = (value) => Buffer.from(value, 'utf8').toString('base64').replace(/.{76}/gu, '$&\r\n');

export function buildMime({ from, fromName, to, subject, text, html, date = new Date(), id = randomUUID() }) {
  for (const address of [from, to]) if (!ADDRESS.test(address)) throw new SmtpError('SMTP_INVALID_ADDRESS');
  if (/[\r\n]/u.test(`${fromName ?? ''}${subject}`)) throw new SmtpError('SMTP_INVALID_HEADER');
  const boundary = `ll-${id}`;
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', base64Body(body)];
  return [
    `From: ${fromName ? `${encodeWord(fromName)} ` : ''}<${from}>`,
    `To: <${to}>`,
    `Subject: ${encodeWord(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`,
    'Auto-Submitted: auto-generated',
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    ...part('text/plain', text),
    ...part('text/html', html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/** Reads complete (possibly multi-line) replies from a socket. */
function replyReader(socket) {
  let buffer = '';
  let waiting = null;
  let failure = null;
  const replies = [];
  let lines = [];
  const settle = () => {
    if (!waiting || (!replies.length && !failure)) return;
    const { resolve, reject } = waiting;
    waiting = null;
    if (replies.length) resolve(replies.shift());
    else reject(failure);
  };
  const onData = (chunk) => {
    buffer += chunk.toString('latin1');
    if (buffer.length > 65536) failure = new SmtpError('SMTP_PROTOCOL');
    let end;
    while ((end = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      lines.push(line);
      if (/^\d{3}(?: |$)/u.test(line)) {
        replies.push({ code: Number(line.slice(0, 3)), lines: lines.map((entry) => entry.slice(4)) });
        lines = [];
      }
    }
    settle();
  };
  const onFail = () => { failure ??= new SmtpError('SMTP_CONNECTION', { retryable: true }); settle(); };
  socket.on('data', onData);
  socket.on('error', onFail);
  socket.on('close', onFail);
  return {
    next: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; settle(); }),
    detach: () => socket.off('data', onData),
  };
}

/**
 * @param {object} options security: 'tls' (implicit, usually 465), 'starttls' (usually 587) or
 * 'none' (in-process test servers and the loopback-only Mailpit mode; SMTP_SECURITY cannot select it).
 */
export async function sendSmtpMail({ host, port, security, username, password, from, to, mime, timeoutMs = 10_000, ca }) {
  if (!ADDRESS.test(from) || !ADDRESS.test(to)) throw new SmtpError('SMTP_INVALID_ADDRESS');
  const tlsOptions = { servername: net.isIP(host) ? undefined : host, ca, minVersion: 'TLSv1.2', rejectUnauthorized: true };
  let socket = security === 'tls' ? tls.connect({ host, port, ...tlsOptions }) : net.connect({ host, port });
  let dataSent = false;
  let timedOut = false;
  // One deadline for the whole exchange, so a slow server cannot hold a request open.
  const deadline = setTimeout(() => { timedOut = true; socket.destroy(new Error('timeout')); }, timeoutMs);
  try {
    let reader = replyReader(socket);
    const expect = async (codes, failureCode) => {
      const reply = await reader.next();
      if (!codes.includes(reply.code)) throw new SmtpError(failureCode, { replyCode: reply.code, retryable: reply.code >= 400 && reply.code < 500 });
      return reply;
    };
    const command = (line, codes, failureCode = 'SMTP_REJECTED') => { socket.write(`${line}\r\n`); return expect(codes, failureCode); };
    const hello = () => command('EHLO [127.0.0.1]', [250]);

    await expect([220], 'SMTP_GREETING');
    let capabilities = await hello();
    if (security === 'starttls') {
      if (!capabilities.lines.some((line) => line.toUpperCase() === 'STARTTLS')) throw new SmtpError('SMTP_TLS_UNAVAILABLE');
      await command('STARTTLS', [220], 'SMTP_TLS_UNAVAILABLE');
      reader.detach();
      // A fresh reader drops anything an attacker injected before the handshake.
      socket = tls.connect({ socket, host, ...tlsOptions }); // host: what the certificate is checked against
      reader = replyReader(socket);
      capabilities = await hello();
    }
    if (username) {
      const auth = capabilities.lines.find((line) => /^AUTH[ =]/iu.test(line))?.toUpperCase() ?? '';
      const b64 = (value) => Buffer.from(value, 'utf8').toString('base64');
      if (auth.includes('PLAIN')) {
        await command(`AUTH PLAIN ${b64(`\0${username}\0${password}`)}`, [235], 'SMTP_AUTH');
      } else {
        await command('AUTH LOGIN', [334], 'SMTP_AUTH');
        await command(b64(username), [334], 'SMTP_AUTH');
        await command(b64(password), [235], 'SMTP_AUTH');
      }
    }
    await command(`MAIL FROM:<${from}>`, [250]);
    await command(`RCPT TO:<${to}>`, [250, 251]);
    await command('DATA', [354]);
    dataSent = true;
    await command(`${mime.replace(/^\./gmu, '..')}\r\n.`, [250]);
    socket.write('QUIT\r\n');
  } catch (error) {
    let failure = error instanceof SmtpError ? error : new SmtpError('SMTP_CONNECTION', { retryable: true });
    if (timedOut) failure = new SmtpError('SMTP_TIMEOUT', { retryable: true });
    else if (/CERT|SSL|TLS|ALTNAME/u.test(socket.authorizationError?.code ?? socket.authorizationError ?? '')) failure = new SmtpError('SMTP_TLS_CERTIFICATE');
    // Once the message is on the wire the server may have accepted it: never send it twice.
    if (dataSent) failure.retryable = false;
    throw failure;
  } finally {
    clearTimeout(deadline);
    socket.end();
    socket.destroy();
  }
}
