/** Human-readable rendering for local development. Input must already be redacted. */
const COLORS = { debug: '\x1b[90m', info: '\x1b[32m', warn: '\x1b[33m', error: '\x1b[31m' };
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

export function shouldUseColor({ env = process.env, isTTY = process.stdout.isTTY } = {}) {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0';
  return Boolean(isTTY);
}

const pad = (value, size = 2) => String(value).padStart(size, '0');

function formatLocalTimestamp(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** Quote anything with whitespace or control characters so a value cannot forge log lines. */
function formatValue(value) {
  if (typeof value === 'string' && /^[^\s"=\x00-\x1f\x7f]+$/.test(value)) return value;
  return JSON.stringify(value) ?? String(value);
}

/**
 * Stack frames only. The message is deliberately dropped: driver and validation messages can
 * embed row values or user input.
 */
export function extractStackFrames(error) {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  const header = String(error.message ?? '');
  const headerEnd = header ? error.stack.indexOf(header) : -1;
  const body = headerEnd >= 0 ? error.stack.slice(headerEnd + header.length) : error.stack;
  return body.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('at '));
}

export function formatPrettyEntry({ date, level, message, context, error, color, redact }) {
  const paint = (code, text) => (color ? `${code}${text}${RESET}` : text);
  const fields = context && typeof context === 'object'
    ? Object.entries(context)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => `${key}=${formatValue(value)}`)
    : [];
  const lines = [[
    paint(DIM, formatLocalTimestamp(date)),
    paint(COLORS[level] ?? COLORS.info, level.toUpperCase().padEnd(5)),
    message.replace(/[\x00-\x1f\x7f]+/g, ' '),
    ...(fields.length > 0 ? [paint(DIM, fields.join(' '))] : []),
  ].join(' ')];

  if (error instanceof Error) {
    lines.push(paint(DIM, `    ${redact(`${error.name}${error.code ? ` [${error.code}]` : ''}`)}`));
    for (const frame of extractStackFrames(error)) lines.push(paint(DIM, `      ${redact(frame)}`));
  }
  return lines.join('\n');
}
