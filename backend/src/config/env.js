import { z } from 'zod';
import { isIP } from 'node:net';
import { parseStrictUtcIsoZTimestampMs } from '../shared/date-helpers.js';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MAX_CONCURRENCY,
  DEFAULT_OLLAMA_MAX_RESPONSE_BYTES,
  DEFAULT_OLLAMA_QUEUE_MAX_WAITING,
  DEFAULT_OLLAMA_TIMEOUT_MS,
  validateLoopbackBaseUrl,
} from '../modules/ai-governance-gateway/local-ollama-client.js';

export const DEC_G5_03_JSON_BODY_LIMIT_BYTES = 262144;
const PLACEHOLDER_TOKENS = ['REPLACE_WITH_', 'CHANGEME', 'TODO_SECRET'];

function isPlaceholderSecret(value) {
  return PLACEHOLDER_TOKENS.some((prefix) => value.includes(prefix));
}

function parseStrictBoolean(value, ctx) {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  ctx.addIssue({
    code: 'custom',
    message: 'Must be strictly "true" or "false"',
  });
  return z.NEVER;
}

function parseExactOriginList(rawValue, ctx) {
  const parts = rawValue
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'CORS_ALLOWED_ORIGINS must include at least one exact http/https origin',
    });
    return z.NEVER;
  }

  const normalized = [];
  for (const item of parts) {
    if (item === '*' || item.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        message: 'CORS_ALLOWED_ORIGINS must not contain wildcards (*)',
      });
      return z.NEVER;
    }

    let parsed;
    try {
      parsed = new URL(item);
    } catch {
      ctx.addIssue({
        code: 'custom',
        message: `Invalid origin URL: ${item}`,
      });
      return z.NEVER;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        message: `Unsupported origin protocol: ${parsed.protocol}`,
      });
      return z.NEVER;
    }

    if (parsed.pathname !== '/' || parsed.search || parsed.hash || item.endsWith('/')) {
      ctx.addIssue({
        code: 'custom',
        message: `Origin must not include path, trailing slash, query, or hash: ${item}`,
      });
      return z.NEVER;
    }

    normalized.push(parsed.origin);
  }

  return Array.from(new Set(normalized));
}

const BASE64URL_32_BYTE_REGEX = /^[A-Za-z0-9_-]{43}$/;

export function isValidBase64Url32ByteKey(rawValue) {
  if (typeof rawValue !== 'string' || !BASE64URL_32_BYTE_REGEX.test(rawValue)) {
    return false;
  }
  const decoded = Buffer.from(rawValue, 'base64url');
  return decoded.length === 32 && decoded.toString('base64url') === rawValue;
}

function parseOptionalString(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseOptionalStrictBoolean(value, ctx) {
  if (value === undefined || value === '') return undefined;
  return parseStrictBoolean(value, ctx);
}

const positiveIntFromEnv = z.coerce.number().int().positive();

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    APP_ENV: z.enum(['development', 'test', 'staging', 'production']),
    DATA_MODE: z.enum(['demo', 'real']).optional(),
    HOST: z.string().trim().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535),

    TRUST_PROXY: z.union([z.boolean(), z.string()]).transform(parseStrictBoolean),
    CORS_ALLOWED_ORIGINS: z.string().transform(parseExactOriginList),

    MYSQL_HOST: z.string().trim().min(1),
    MYSQL_PORT: z.coerce.number().int().min(1).max(65535),
    MYSQL_USER: z.string().trim().min(1),
    MYSQL_PASSWORD: z.string().min(1),
    MYSQL_DATABASE: z.string().trim().min(1),
    MYSQL_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
    MYSQL_SSL_CA: z.string().trim().min(1),
    MYSQL_TLS_SERVER_NAME: z.string().trim().min(1).refine((value) => isIP(value) === 0, {
      message: 'MYSQL_TLS_SERVER_NAME must be a DNS SAN name, not an IP address',
    }),

    ACCESS_JWT_TTL_SECONDS: positiveIntFromEnv.max(900).default(900),
    REFRESH_IDLE_TTL_SECONDS: positiveIntFromEnv.default(604800),
    REFRESH_ABSOLUTE_TTL_SECONDS: positiveIntFromEnv.default(2592000),
    JWT_ISSUER: z.string().trim().min(1).default('learnloop-api'),
    JWT_AUDIENCE: z.string().trim().min(1).default('learnloop-api-v1'),
    JWT_CLOCK_TOLERANCE_SECONDS: z.coerce.number().int().min(0).max(15).default(15),
    JWT_KEY_ID: z.string().trim().min(1).max(64).default('k1'),
    JWT_SIGNING_SECRET: z.string().min(32),
    // Keys the pseudonym under which senders find their own restricted feedback.
    SUPPORT_SENDER_REF_KEY: z.preprocess(parseOptionalString, z.string().regex(/^[A-Za-z0-9_-]{43}$/u, 'SUPPORT_SENDER_REF_KEY must be a 43-char Base64URL encoding of 32 random bytes').optional()),
    JWT_PREVIOUS_KEY_ID: z.preprocess(parseOptionalString, z.string().min(1).max(64).optional()),
    JWT_PREVIOUS_SIGNING_SECRET: z.preprocess(parseOptionalString, z.string().optional()),
    JWT_PREVIOUS_KEY_VALID_UNTIL: z.preprocess(parseOptionalString, z.string().optional()),
    COOKIE_SECURE: z.union([z.boolean(), z.string()]).optional().transform(parseOptionalStrictBoolean),

    MAIL_TRANSPORT_MODE: z.enum(['disabled', 'console_mock', 'file_sink', 'mailpit', 'smtp']).default('disabled'),
    MAILPIT_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    MAIL_SINK_DIR: z.preprocess(parseOptionalString, z.string().min(1).optional()),
    PUBLIC_APP_URL: z.preprocess(parseOptionalString, z.string().url().optional()),
    MAIL_FROM_ADDRESS: z.preprocess(parseOptionalString, z.string().email().max(254).optional()),
    MAIL_FROM_NAME: z.string().trim().max(80).regex(/^[^\r\n<>"]*$/u).default('LearnLoop'),
    SMTP_HOST: z.preprocess(parseOptionalString, z.string().min(1).max(253).optional()),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURITY: z.enum(['starttls', 'tls']).default('starttls'),
    SMTP_USER: z.preprocess(parseOptionalString, z.string().max(254).optional()),
    SMTP_PASSWORD: z.preprocess(parseOptionalString, z.string().max(512).optional()),
    SMTP_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(10_000),
    MAIL_ALLOW_LOOPBACK_LINKS: z.union([z.boolean(), z.string()]).default('false').transform(parseStrictBoolean),
    AI_PROVIDER_MODE: z.enum(['disabled', 'mock_deterministic', 'local_ollama', 'live_api']).default('mock_deterministic'),
    AI_UC_03_ENABLED: z.union([z.boolean(), z.string()]).default('false').transform(parseStrictBoolean),
    // PROVISIONAL / BENCHMARK-GATED
    AI_LOCAL_BASE_URL: z.string().trim().min(1).default(DEFAULT_OLLAMA_BASE_URL).transform((rawUrl, ctx) => {
      try {
        return validateLoopbackBaseUrl(rawUrl);
      } catch (err) {
        ctx.addIssue({
          code: 'custom',
          message: err?.message || 'AI_LOCAL_BASE_URL must be a loopback http:// URL',
        });
        return z.NEVER;
      }
    }),
    AI_LOCAL_MODEL: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/u, {
        message: 'AI_LOCAL_MODEL contains invalid characters',
      })
      .default('gemma3:1b-it-qat'),
    AI_LOCAL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(180_000).default(DEFAULT_OLLAMA_TIMEOUT_MS),
    AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(DEFAULT_OLLAMA_MAX_CONCURRENCY),
    AI_QUEUE_MAX_WAITING: z.coerce.number().int().min(0).max(50).default(DEFAULT_OLLAMA_QUEUE_MAX_WAITING),
    AI_LOCAL_MAX_RESPONSE_BYTES: z.coerce.number().int().min(4_096).max(524_288).default(DEFAULT_OLLAMA_MAX_RESPONSE_BYTES),

    MARKET_SYNC_ENABLED: z.union([z.boolean(), z.string()]).default('true').transform(parseStrictBoolean),
    MARKET_SYNC_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(12_000),
    MARKET_SYNC_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    MARKET_SYNC_MAX_RECORDS_PER_SOURCE: z.coerce.number().int().min(1).max(100).default(25),

    HTTP_DEFAULT_PAGE_SIZE: positiveIntFromEnv.max(100).default(20),
    HTTP_MAX_PAGE_SIZE: positiveIntFromEnv.max(100).default(100),
    // V1 fixes the JSON request-body limit for V1; callers may omit it but may not override it.
    JSON_BODY_LIMIT_BYTES: z.preprocess(
      (v) => (v === '' || v === undefined ? undefined : v),
      positiveIntFromEnv.optional(),
    ),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((cfg, ctx) => {
    // Reject forbidden non-LearnLoop database targets at config parse boundary.
    const forbiddenSchemas = new Set(['demo_express', 'mysql', 'information_schema', 'performance_schema', 'sys']);
    if (forbiddenSchemas.has(cfg.MYSQL_DATABASE.toLowerCase())) {
      ctx.addIssue({
        code: 'custom',
        path: ['MYSQL_DATABASE'],
        message: `Forbidden system or external database schema: ${cfg.MYSQL_DATABASE}`,
      });
    }

    if (cfg.HTTP_DEFAULT_PAGE_SIZE > cfg.HTTP_MAX_PAGE_SIZE) {
      ctx.addIssue({
        code: 'custom',
        path: ['HTTP_DEFAULT_PAGE_SIZE'],
        message: 'HTTP_DEFAULT_PAGE_SIZE cannot exceed HTTP_MAX_PAGE_SIZE',
      });
    }

    if (cfg.JSON_BODY_LIMIT_BYTES !== undefined && cfg.JSON_BODY_LIMIT_BYTES !== DEC_G5_03_JSON_BODY_LIMIT_BYTES) {
      ctx.addIssue({
        code: 'custom',
        path: ['JSON_BODY_LIMIT_BYTES'],
        message: `V1 fixes JSON_BODY_LIMIT_BYTES at ${DEC_G5_03_JSON_BODY_LIMIT_BYTES}`,
      });
    }

    if (cfg.REFRESH_IDLE_TTL_SECONDS > cfg.REFRESH_ABSOLUTE_TTL_SECONDS) {
      ctx.addIssue({
        code: 'custom',
        path: ['REFRESH_IDLE_TTL_SECONDS'],
        message: 'REFRESH_IDLE_TTL_SECONDS cannot exceed REFRESH_ABSOLUTE_TTL_SECONDS',
      });
    }

    if (!isPlaceholderSecret(cfg.JWT_SIGNING_SECRET) && !isValidBase64Url32ByteKey(cfg.JWT_SIGNING_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SIGNING_SECRET'],
        message: 'JWT_SIGNING_SECRET must be a 43-char Base64URL encoding of 32 cryptographic random bytes',
      });
    }

    const hasAnyPrevKeyField = Boolean(
      cfg.JWT_PREVIOUS_KEY_ID || cfg.JWT_PREVIOUS_SIGNING_SECRET || cfg.JWT_PREVIOUS_KEY_VALID_UNTIL,
    );

    if (hasAnyPrevKeyField) {
      if (!cfg.JWT_PREVIOUS_KEY_ID) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_PREVIOUS_KEY_ID'],
          message: 'JWT_PREVIOUS_KEY_ID is required when configuring previous JWT signing key',
        });
      }
      if (!cfg.JWT_PREVIOUS_SIGNING_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_PREVIOUS_SIGNING_SECRET'],
          message: 'JWT_PREVIOUS_SIGNING_SECRET is required when configuring previous JWT signing key',
        });
      }
      if (!cfg.JWT_PREVIOUS_KEY_VALID_UNTIL) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_PREVIOUS_KEY_VALID_UNTIL'],
          message: 'JWT_PREVIOUS_KEY_VALID_UNTIL (absolute UTC ISO timestamp) is required when configuring previous JWT signing key',
        });
      }
    }

    if (cfg.JWT_PREVIOUS_KEY_ID && cfg.JWT_PREVIOUS_KEY_ID === cfg.JWT_KEY_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_PREVIOUS_KEY_ID'],
        message: 'JWT_PREVIOUS_KEY_ID must differ from active JWT_KEY_ID',
      });
    }

    if (
      cfg.JWT_PREVIOUS_SIGNING_SECRET &&
      !isPlaceholderSecret(cfg.JWT_PREVIOUS_SIGNING_SECRET) &&
      !isValidBase64Url32ByteKey(cfg.JWT_PREVIOUS_SIGNING_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_PREVIOUS_SIGNING_SECRET'],
        message: 'JWT_PREVIOUS_SIGNING_SECRET must be a 43-char Base64URL encoding of 32 cryptographic random bytes',
      });
    }

    if (cfg.JWT_PREVIOUS_KEY_VALID_UNTIL) {
      const parsedMs = parseStrictUtcIsoZTimestampMs(cfg.JWT_PREVIOUS_KEY_VALID_UNTIL);
      if (parsedMs === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_PREVIOUS_KEY_VALID_UNTIL'],
          message: 'JWT_PREVIOUS_KEY_VALID_UNTIL must be a valid calendar UTC ISO-8601 timestamp ending in Z',
        });
      }
    }

    if (cfg.NODE_ENV === 'production' && cfg.APP_ENV !== 'staging' && cfg.APP_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_ENV'],
        message: 'NODE_ENV="production" requires APP_ENV to be "staging" or "production"',
      });
    }

    // Staging / Production fail-fast guards
    if (cfg.APP_ENV === 'production' || cfg.APP_ENV === 'staging') {
      if (cfg.COOKIE_SECURE === false) {
        ctx.addIssue({
          code: 'custom',
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE must be true in staging and production',
        });
      }
      if (cfg.CORS_ALLOWED_ORIGINS.some((origin) => !origin.startsWith('https://'))) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: 'Staging and production require https:// origins in CORS_ALLOWED_ORIGINS',
        });
      }
      if (
        cfg.CORS_ALLOWED_ORIGINS.some((origin) => {
          try {
            const host = new URL(origin).hostname.toLowerCase();
            return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
          } catch {
            return false;
          }
        })
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: 'Staging and production must not allow localhost/loopback origins in CORS_ALLOWED_ORIGINS',
        });
      }
      if (cfg.NODE_ENV !== 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['NODE_ENV'],
          message: 'NODE_ENV must be "production" when APP_ENV is staging or production',
        });
      }
      if (isPlaceholderSecret(cfg.MYSQL_USER) || isPlaceholderSecret(cfg.MYSQL_PASSWORD)) {
        ctx.addIssue({
          code: 'custom',
          path: ['MYSQL_PASSWORD'],
          message: 'Placeholder MySQL credentials are forbidden in staging or production',
        });
      }
      if (
        isPlaceholderSecret(cfg.JWT_SIGNING_SECRET) ||
        (cfg.JWT_PREVIOUS_SIGNING_SECRET && isPlaceholderSecret(cfg.JWT_PREVIOUS_SIGNING_SECRET))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_SIGNING_SECRET'],
          message: 'Placeholder JWT signing secret is forbidden in staging or production',
        });
      }
      if (['console_mock', 'file_sink', 'mailpit'].includes(cfg.MAIL_TRANSPORT_MODE)) {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_TRANSPORT_MODE'],
          message: `${cfg.MAIL_TRANSPORT_MODE} mailer is forbidden in staging or production`,
        });
      }
    }

    // Mail that reaches a person needs a sender and a link that person can open.
    const requireMailSetting = (field, message) => ctx.addIssue({ code: 'custom', path: [field], message });
    if (cfg.MAIL_TRANSPORT_MODE === 'file_sink') {
      if (!cfg.MAIL_SINK_DIR) requireMailSetting('MAIL_SINK_DIR', 'MAIL_SINK_DIR is required when MAIL_TRANSPORT_MODE is file_sink');
      if (!cfg.PUBLIC_APP_URL) requireMailSetting('PUBLIC_APP_URL', 'PUBLIC_APP_URL is required when MAIL_TRANSPORT_MODE is file_sink');
    }
    if (cfg.MAIL_TRANSPORT_MODE === 'mailpit' && !cfg.PUBLIC_APP_URL) {
      requireMailSetting('PUBLIC_APP_URL', 'PUBLIC_APP_URL is required when MAIL_TRANSPORT_MODE is mailpit');
    }
    if (cfg.MAIL_TRANSPORT_MODE === 'smtp') {
      for (const field of ['SMTP_HOST', 'MAIL_FROM_ADDRESS', 'PUBLIC_APP_URL']) {
        if (!cfg[field]) requireMailSetting(field, `${field} is required when MAIL_TRANSPORT_MODE is smtp`);
      }
      if (Boolean(cfg.SMTP_USER) !== Boolean(cfg.SMTP_PASSWORD)) requireMailSetting('SMTP_PASSWORD', 'SMTP_USER and SMTP_PASSWORD must be set together');
    }
    if (cfg.PUBLIC_APP_URL && ['smtp', 'file_sink', 'mailpit'].includes(cfg.MAIL_TRANSPORT_MODE)) {
      const url = new URL(cfg.PUBLIC_APP_URL);
      const loopback = /^(localhost|.*\.localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/u.test(url.hostname.toLowerCase());
      const deployed = cfg.APP_ENV === 'production' || cfg.APP_ENV === 'staging';
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        requireMailSetting('PUBLIC_APP_URL', 'PUBLIC_APP_URL must be a plain http(s) address without credentials, query or fragment');
      }
      if (deployed && (url.protocol !== 'https:' || loopback)) {
        requireMailSetting('PUBLIC_APP_URL', 'PUBLIC_APP_URL must be a public https:// address in staging and production');
      } else if (cfg.MAIL_TRANSPORT_MODE === 'smtp' && loopback && !cfg.MAIL_ALLOW_LOOPBACK_LINKS) {
        requireMailSetting('PUBLIC_APP_URL', 'A localhost PUBLIC_APP_URL would not open for the recipient (development only: set MAIL_ALLOW_LOOPBACK_LINKS=true to test with your own inbox)');
      }
    }

    if (cfg.APP_ENV === 'production') {
      if (cfg.MAIL_TRANSPORT_MODE === 'disabled') {
        ctx.addIssue({
          code: 'custom',
          path: ['MAIL_TRANSPORT_MODE'],
          message: 'Production requires configured SMTP mail transport (disabled is forbidden)',
        });
      }
      if (cfg.AI_PROVIDER_MODE === 'mock_deterministic') {
        ctx.addIssue({
          code: 'custom',
          path: ['AI_PROVIDER_MODE'],
          message: 'Production must not use AI_PROVIDER_MODE=mock_deterministic',
        });
      }
    }

    // automated tests must remain deterministic/mock (never live_api or local_ollama).
    if (cfg.APP_ENV === 'test' && (cfg.AI_PROVIDER_MODE === 'live_api' || cfg.AI_PROVIDER_MODE === 'local_ollama')) {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER_MODE'],
        message: `Automated tests must not use ${cfg.AI_PROVIDER_MODE} AI mode`,
      });
    }
  });

/**
 * Validate raw environment variables fail-fast without printing secret values.
 * Note: parseEnv() validates the supplied env object (default: process.env) and does NOT auto-load .env files;
 * invoke Node 24 with `--env-file-if-exists=.env` (see package.json "start") when reading a local .env file.
 */
export function parseEnv(rawEnv = process.env, { now = () => new Date() } = {}) {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const summary = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    const err = new Error(`Invalid environment configuration: ${summary}`);
    err.code = 'ENV_VALIDATION_FAILED';
    err.issues = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || '<root>',
      message: issue.message,
    }));
    throw err;
  }

  let prevKeyValidUntilMs;
  let normalizedPrevKeyValidUntilUtc;
  if (result.data.JWT_PREVIOUS_KEY_VALID_UNTIL) {
    prevKeyValidUntilMs = parseStrictUtcIsoZTimestampMs(result.data.JWT_PREVIOUS_KEY_VALID_UNTIL);
    const maxAllowedWindowMs =
      (result.data.ACCESS_JWT_TTL_SECONDS + result.data.JWT_CLOCK_TOLERANCE_SECONDS) * 1000;
    const maxDeadlineMs = now().getTime() + maxAllowedWindowMs;
    if (prevKeyValidUntilMs > maxDeadlineMs) {
      const err = new Error(
        'Invalid environment configuration: JWT_PREVIOUS_KEY_VALID_UNTIL exceeds ACCESS_JWT_TTL_SECONDS + JWT_CLOCK_TOLERANCE_SECONDS window',
      );
      err.code = 'ENV_VALIDATION_FAILED';
      err.issues = [
        {
          field: 'JWT_PREVIOUS_KEY_VALID_UNTIL',
          message: 'JWT_PREVIOUS_KEY_VALID_UNTIL must not exceed now + ACCESS_JWT_TTL_SECONDS + JWT_CLOCK_TOLERANCE_SECONDS',
        },
      ];
      throw err;
    }
    normalizedPrevKeyValidUntilUtc = new Date(prevKeyValidUntilMs).toISOString();
  }

  const effectiveCookieSecure =
    result.data.COOKIE_SECURE !== undefined
      ? result.data.COOKIE_SECURE
      : result.data.APP_ENV === 'staging' || result.data.APP_ENV === 'production';

  const effectiveDataMode =
    result.data.DATA_MODE ?? (result.data.APP_ENV === 'production' ? 'real' : 'demo');

  return Object.freeze({
    ...result.data,
    DATA_MODE: effectiveDataMode,
    JWT_PREVIOUS_KEY_VALID_UNTIL: normalizedPrevKeyValidUntilUtc,
    JWT_PREVIOUS_KEY_VALID_UNTIL_MS: prevKeyValidUntilMs,
    COOKIE_SECURE: effectiveCookieSecure,
    JSON_BODY_LIMIT_BYTES: DEC_G5_03_JSON_BODY_LIMIT_BYTES,
    JSON_BODY_LIMIT_PROVISIONAL: false,
    AI_RUNTIME_PARAMS_PROVISIONAL: true,
    CORS_ALLOWED_ORIGINS: Object.freeze([...result.data.CORS_ALLOWED_ORIGINS]),
  });
}
