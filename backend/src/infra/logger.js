import { formatPrettyEntry, shouldUseColor } from './log-format.js';

export const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|authorization|cookie|set-cookie|jwt|credential|private_?journal|journal_?body|learning_?journal|sender_?user_?id|sender_?email|recipient_?email|to_?email|api_?key|verbatim|prompt|raw_?prompt|system_?prompt|ollama_?url|ai_?local_?base_?url/i;

export const SENSITIVE_STRING_PATTERNS = Object.freeze([
  { name: 'BEARER_TOKEN', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, replacement: 'Bearer [REDACTED]' },
  { name: 'JWT_TOKEN', regex: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, replacement: '[REDACTED_JWT]' },
  { name: 'ARGON2_HASH', regex: /\$argon2(?:id|i|d)\$[^\s"']+/gi, replacement: '[REDACTED_HASH]' },
  { name: 'PRIVATE_KEY_PEM', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, replacement: '[REDACTED_PRIVATE_KEY]' },
  { name: 'URL_TOKEN_PARAM', regex: /([?&](?:token|reset_token|verification_token|oneTimeToken|code)=)[^&\s"']+/gi, replacement: '$1[REDACTED]' },
  { name: 'EMAIL_ADDRESS', regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, replacement: '[REDACTED_EMAIL]' },
]);

const LEVEL_PRIORITY = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function containsSensitiveStringValue(value) {
  if (typeof value !== 'string') return false;
  return SENSITIVE_STRING_PATTERNS.some(({ regex }) => {
    regex.lastIndex = 0;
    return regex.test(value);
  });
}

export function redactSensitiveString(input) {
  let out = String(input);
  for (const { regex, replacement } of SENSITIVE_STRING_PATTERNS) {
    regex.lastIndex = 0;
    out = out.replace(regex, replacement);
  }
  return out;
}

/**
 * Recursively redact sensitive keys/values (including Error messages and nested causes) before logging.
 * Zero external logging package.
 */
export function redactValue(input, seen = new WeakSet(), depth = 0) {
  if (input === null || input === undefined) return input;
  if (depth > 8) return '[MAX_DEPTH]';

  if (typeof input === 'string') {
    return redactSensitiveString(input);
  }

  if (typeof input !== 'object') return input;

  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? 'Invalid Date' : input.toISOString();
  }

  if (seen.has(input)) return '[CIRCULAR]';
  seen.add(input);

  if (input instanceof Error) {
    return {
      name: input.name,
      message: redactSensitiveString(input.message),
      ...(input.code ? { code: input.code } : {}),
      ...(input.cause !== undefined ? { cause: redactValue(input.cause, seen, depth + 1) } : {}),
    };
  }

  if (Array.isArray(input)) {
    return input.map((item) => redactValue(item, seen, depth + 1));
  }

  const out = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactValue(val, seen, depth + 1);
    }
  }
  return out;
}

/** Pretty output is for local development only; every other environment keeps structured JSON. */
export function resolveLogFormat({ NODE_ENV, APP_ENV } = {}) {
  return NODE_ENV === 'development' && APP_ENV === 'development' ? 'pretty' : 'json';
}

/**
 * Create a lightweight logger port adapter with redaction: structured JSON (default) or
 * human-readable "pretty" lines. The optional `{ error }` third argument adds stack frames to
 * pretty output only; JSON output never includes it.
 */
export function createLogger({
  level = 'info',
  format = 'json',
  color = shouldUseColor(),
  sink = (line) => process.stdout.write(`${line}\n`),
  now = () => new Date(),
} = {}) {
  const minPriority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info;

  function emit(entryLevel, message, context = {}, { error } = {}) {
    if ((LEVEL_PRIORITY[entryLevel] ?? LEVEL_PRIORITY.info) < minPriority) {
      return;
    }
    const date = now();
    const payload = {
      timestampUtc: date.toISOString(),
      level: entryLevel,
      message: redactSensitiveString(message),
      ...(context && Object.keys(context).length > 0 ? { context: redactValue(context) } : {}),
    };
    if (format === 'pretty') {
      sink(formatPrettyEntry({
        date,
        level: entryLevel,
        message: payload.message,
        context: payload.context,
        error,
        color,
        redact: redactSensitiveString,
      }));
      return;
    }
    sink(JSON.stringify(payload));
  }

  return Object.freeze({
    debug: (message, context, extra) => emit('debug', message, context, extra),
    info: (message, context, extra) => emit('info', message, context, extra),
    warn: (message, context, extra) => emit('warn', message, context, extra),
    error: (message, context, extra) => emit('error', message, context, extra),
  });
}
