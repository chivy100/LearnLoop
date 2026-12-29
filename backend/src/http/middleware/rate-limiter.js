import { createHash } from 'node:crypto';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from '../../shared/errors/app-error.js';
import {
  buildRefreshRateLimitPrefix,
  extractRefreshTokenFromCookieHeader,
} from '../security/refresh-cookie.js';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
export const DEFAULT_RATE_LIMIT_MAX_ENTRIES = 10_000;

/**
 * Bounded single-process in-memory Store for express-rate-limit@8.7.6:
 * - Enforces hard cap (default 10,000 entries) per Store instance.
 * - Never evicts active unexpired entries (no LRU bypass).
 * - Reclaims expired entries first when capacity is hit; otherwise fails closed (429 RATE_LIMIT_EXCEEDED).
 * - Uses .unref() interval + explicit shutdown() so cleanup timers never hang tests.
 */
export class BoundedMemoryStore {
  constructor({ maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES, now = () => new Date() } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('BoundedMemoryStore requires a positive integer maxEntries');
    }
    this.maxEntries = maxEntries;
    this.now = now;
    this.entries = new Map();
    this.windowMs = FIFTEEN_MINUTES_MS;
    this.configuredLimit = 1;
    this.localKeys = true;
    this.interval = null;
  }

  init(options) {
    this.windowMs = options.windowMs;
    this.configuredLimit = typeof options.limit === 'number' && options.limit >= 1 ? options.limit : 1;
    if (this.interval) {
      clearInterval(this.interval);
    }
    const cleanupMs = Math.max(100, Math.min(this.windowMs, 60_000));
    this.interval = setInterval(() => {
      this.pruneExpired();
    }, cleanupMs);
    this.interval.unref?.();
  }

  pruneExpired(nowMs = this.now().getTime()) {
    let evictedExpiredCount = 0;
    let earliestActiveResetTimeMs = null;

    for (const [k, entry] of this.entries.entries()) {
      if (entry.resetTimeMs <= nowMs) {
        this.entries.delete(k);
        evictedExpiredCount += 1;
      } else if (earliestActiveResetTimeMs === null || entry.resetTimeMs < earliestActiveResetTimeMs) {
        earliestActiveResetTimeMs = entry.resetTimeMs;
      }
    }

    return {
      evictedExpiredCount,
      earliestActiveResetTimeMs,
    };
  }

  getActiveEntryCount() {
    return this.entries.size;
  }

  async get(key) {
    const nowMs = this.now().getTime();
    const existing = this.entries.get(key);
    if (!existing) {
      return undefined;
    }
    if (existing.resetTimeMs <= nowMs) {
      this.entries.delete(key);
      return undefined;
    }
    return {
      totalHits: existing.totalHits,
      resetTime: existing.resetTime,
    };
  }

  async increment(key) {
    const nowMs = this.now().getTime();
    const existing = this.entries.get(key);

    if (existing) {
      if (existing.resetTimeMs <= nowMs) {
        existing.totalHits = 1;
        existing.resetTimeMs = nowMs + this.windowMs;
        existing.resetTime = new Date(existing.resetTimeMs);
        return {
          totalHits: 1,
          resetTime: existing.resetTime,
        };
      }

      existing.totalHits += 1;
      return {
        totalHits: existing.totalHits,
        resetTime: existing.resetTime,
      };
    }

    if (this.entries.size >= this.maxEntries) {
      const { earliestActiveResetTimeMs } = this.pruneExpired(nowMs);
      if (this.entries.size >= this.maxEntries) {
        const retryAtMs =
          earliestActiveResetTimeMs !== null && earliestActiveResetTimeMs > nowMs
            ? earliestActiveResetTimeMs
            : nowMs + this.windowMs;
        // Fail closed for new keys when bounded store is saturated without evicting active buckets
        return {
          totalHits: Math.max(this.configuredLimit + 1, 1),
          resetTime: new Date(retryAtMs),
        };
      }
    }

    const resetTimeMs = nowMs + this.windowMs;
    const resetTime = new Date(resetTimeMs);
    this.entries.set(key, {
      totalHits: 1,
      resetTimeMs,
      resetTime,
    });
    return {
      totalHits: 1,
      resetTime,
    };
  }

  async decrement(key) {
    const nowMs = this.now().getTime();
    const existing = this.entries.get(key);
    if (!existing) return;
    if (existing.resetTimeMs <= nowMs) {
      this.entries.delete(key);
      return;
    }
    if (existing.totalHits > 0) {
      existing.totalHits -= 1;
    }
  }

  async resetKey(key) {
    this.entries.delete(key);
  }

  async resetAll() {
    this.entries.clear();
  }

  /** Synchronous bounded bucket used by multi-dimension approved policies. */
  consume(key, { limit, windowMs }) {
    if (typeof key !== 'string' || key.length === 0 || !Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1) {
      throw new Error('Invalid bounded rate-limit bucket request');
    }
    const nowMs = this.now().getTime();
    let entry = this.entries.get(key);
    if (entry && entry.resetTimeMs <= nowMs) {
      this.entries.delete(key);
      entry = null;
    }
    if (!entry) {
      if (this.entries.size >= this.maxEntries) {
        this.pruneExpired(nowMs);
        if (this.entries.size >= this.maxEntries) return { allowed: false, resetTimeMs: nowMs + windowMs, saturated: true };
      }
      entry = { totalHits: 0, resetTimeMs: nowMs + windowMs, resetTime: new Date(nowMs + windowMs) };
      this.entries.set(key, entry);
    }
    entry.totalHits += 1;
    return { allowed: entry.totalHits <= limit, resetTimeMs: entry.resetTimeMs, saturated: false };
  }

  shutdown() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.entries.clear();
  }
}

/**
 * Resolve verified network peer IP without trusting spoofable X-Forwarded-For when TRUST_PROXY=false.
 */
export function resolveNormalizedIpKey(req) {
  const trustProxy = Boolean(typeof req.app?.get === 'function' ? req.app.get('trust proxy') : false);
  const candidateIp = trustProxy ? req.ip : req.socket?.remoteAddress || req.ip;
  return ipKeyGenerator(candidateIp || '127.0.0.1');
}

function normalizeEmailForRateLimit(rawEmail) {
  if (typeof rawEmail !== 'string') return '';
  return rawEmail.normalize('NFC').trim().toLowerCase();
}

function normalizedEmailRateLimitDigest(rawEmail) {
  const normalized = normalizeEmailForRateLimit(rawEmail);
  if (!normalized) return '';
  return createHash('sha256').update(normalized, 'utf8').digest('base64url');
}

function createWindowLimiter({
  windowMs,
  limit,
  keyGenerator,
  message = 'Too many requests; please retry later',
  skip = undefined,
  storesToTrack = null,
  maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  now = () => new Date(),
}) {
  const store = new BoundedMemoryStore({ maxEntries, now });
  if (Array.isArray(storesToTrack)) {
    storesToTrack.push(store);
  }

  return rateLimit({
    windowMs,
    limit,
    store,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: false,
    skipSuccessfulRequests: false,
    skipFailedRequests: false,
    skip,
    keyGenerator,
    handler(req, res, next) {
      const resetTime = req.rateLimit?.resetTime;
      const nowMs = now().getTime();
      const retryAfterSeconds =
        resetTime instanceof Date
          ? Math.max(1, Math.ceil((resetTime.getTime() - nowMs) / 1000))
          : Math.max(1, Math.ceil(windowMs / 1000));

      return next(
        new AppError({
          statusCode: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          headers: { 'Retry-After': String(retryAfterSeconds) },
        }),
      );
    },
  });
}

function createPolicyBucketMiddleware({ store, key, limit, windowMs, message }) {
  if (!(store instanceof BoundedMemoryStore) || typeof key !== 'function') {
    throw new Error('Approved policy limiter requires a bounded store and key resolver');
  }
  return function policyBucketMiddleware(req, _res, next) {
    try {
      const result = store.consume(key(req), { limit, windowMs });
      if (result.allowed) return next();
      const retryAfterSeconds = Math.max(1, Math.ceil((result.resetTimeMs - store.now().getTime()) / 1000));
      return next(new AppError({
        statusCode: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        message,
        headers: { 'Retry-After': String(retryAfterSeconds) },
      }));
    } catch (error) {
      if (error instanceof AppError) return next(error);
      return next(new AppError({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Request protection is temporarily unavailable',
        headers: { 'Retry-After': '1' },
      }));
    }
  };
}

function createApprovedPolicyLimiters({ trackedStores, now, maxEntries, prefix, ipLimit, actorLimit, actorKey }) {
  const ipStore = new BoundedMemoryStore({ maxEntries, now });
  ipStore.init({ windowMs: FIFTEEN_MINUTES_MS, limit: ipLimit });
  const actorStore = new BoundedMemoryStore({ maxEntries, now });
  actorStore.init({ windowMs: FIFTEEN_MINUTES_MS, limit: actorLimit });
  trackedStores.push(ipStore, actorStore);
  const ip = createPolicyBucketMiddleware({
    store: ipStore,
    key: (req) => `${prefix}:ip:${resolveNormalizedIpKey(req)}`,
    limit: ipLimit,
    windowMs: FIFTEEN_MINUTES_MS,
    message: 'Too many requests; please retry later',
  });
  const actor = createPolicyBucketMiddleware({
    store: actorStore,
    key: actorKey,
    limit: actorLimit,
    windowMs: FIFTEEN_MINUTES_MS,
    message: 'Too many requests; please retry later',
  });
  return Object.freeze({ ip, actor, ipStore, actorStore });
}

/** Check-ins count towards class figures, so one person may send only a few per window. */
export function createPulseSubmitLimiter({ limit = 10, windowMs = FIFTEEN_MINUTES_MS, now = () => new Date() } = {}) {
  return createWindowLimiter({
    windowMs,
    limit,
    keyGenerator: (req) => `pulse:user:${req.auth.userId}`,
    message: 'Too many check-ins; please try again later',
    now,
  });
}

/**
 * Create approved Auth Rate Limiters using express-rate-limit@8.7.6 + BoundedMemoryStore (10,000 maxEntries).
 * Does NOT trust client X-Forwarded-For when TRUST_PROXY=false and never echoes email/token/user keys in 429 output.
 */
export function createAuthRateLimiters({
  limitsOverride = {},
  maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  now = () => new Date(),
} = {}) {
  const trackedStores = [];

  const loginIp = createWindowLimiter({
    windowMs: limitsOverride.loginIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.loginIpLimit ?? 60,
    keyGenerator: (req) => `login:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const loginIpEmail = createWindowLimiter({
    windowMs: limitsOverride.loginIpEmailWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.loginIpEmailLimit ?? 10,
    skip: (req) => normalizedEmailRateLimitDigest(req.body?.email) === '',
    keyGenerator: (req) =>
      `login:ip-email:${resolveNormalizedIpKey(req)}:${normalizedEmailRateLimitDigest(req.body?.email)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const verifyEmailIp = createWindowLimiter({
    windowMs: limitsOverride.verifyWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.verifyLimit ?? 15,
    keyGenerator: (req) => `verify:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const verifyEmailResendIp = createWindowLimiter({
    windowMs: limitsOverride.verifyResendIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.verifyResendIpLimit ?? 20,
    keyGenerator: (req) => `verify-resend:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const verifyEmailResendIpEmail = createWindowLimiter({
    windowMs: limitsOverride.verifyResendIpEmailWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.verifyResendIpEmailLimit ?? 5,
    skip: (req) => normalizedEmailRateLimitDigest(req.body?.email) === '',
    keyGenerator: (req) =>
      `verify-resend:ip-email:${resolveNormalizedIpKey(req)}:${normalizedEmailRateLimitDigest(req.body?.email)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const registerIp = createWindowLimiter({
    windowMs: limitsOverride.registerWindowMs ?? ONE_HOUR_MS,
    limit: limitsOverride.registerLimit ?? 10,
    keyGenerator: (req) => `register:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const passwordResetRequestIp = createWindowLimiter({
    windowMs: limitsOverride.resetReqIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.resetReqIpLimit ?? 20,
    keyGenerator: (req) => `reset-req:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const passwordResetRequestIpEmail = createWindowLimiter({
    windowMs: limitsOverride.resetReqIpEmailWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.resetReqIpEmailLimit ?? 5,
    skip: (req) => normalizedEmailRateLimitDigest(req.body?.email) === '',
    keyGenerator: (req) =>
      `reset-req:ip-email:${resolveNormalizedIpKey(req)}:${normalizedEmailRateLimitDigest(req.body?.email)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const passwordResetConfirmIp = createWindowLimiter({
    windowMs: limitsOverride.resetConfirmWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.resetConfirmLimit ?? 10,
    keyGenerator: (req) => `reset-confirm:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const refreshIp = createWindowLimiter({
    windowMs: limitsOverride.refreshIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.refreshIpLimit ?? 60,
    keyGenerator: (req) => `refresh:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const refreshIpTokenPrefix = createWindowLimiter({
    windowMs: limitsOverride.refreshIpTokenWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.refreshIpTokenLimit ?? 30,
    keyGenerator: (req) => {
      const token = extractRefreshTokenFromCookieHeader(req.headers?.cookie);
      return `refresh:ip-tok:${resolveNormalizedIpKey(req)}:${buildRefreshRateLimitPrefix(token)}`;
    },
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  // Logout limit for POST /logout & POST /logout-all (60 req / 15m / IP)
  const logoutIp = createWindowLimiter({
    windowMs: limitsOverride.logoutIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.logoutIpLimit ?? 60,
    keyGenerator: (req) => `logout:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const logoutAllIp = createWindowLimiter({
    windowMs: limitsOverride.logoutAllIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.logoutAllIpLimit ?? 60,
    keyGenerator: (req) => `logout-all:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  // standard authenticated rate limit for GET /me/contexts (300 req / 15m / IP, 120 req / 15m / authenticated user)
  const meContextsIp = createWindowLimiter({
    windowMs: limitsOverride.meContextsIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.meContextsIpLimit ?? 300,
    keyGenerator: (req) => `me-contexts:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const meContextsUser = createWindowLimiter({
    windowMs: limitsOverride.meContextsUserWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.meContextsUserLimit ?? 120,
    keyGenerator: (req) => {
      if (!req.auth?.userId) {
        throw new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required before user rate limiting',
        });
      }
      return `me-contexts:user:${req.auth.userId}`;
    },
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  // Personal Growth (1200 req / 15m / IP, 600 req / 15m / authenticated user): one tab view costs up to three reads.
  // Isolated bounded stores so Personal Growth never shares buckets with /me/contexts.
  const personalGrowthIp = createWindowLimiter({
    windowMs: limitsOverride.personalGrowthIpWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.personalGrowthIpLimit ?? 1200,
    keyGenerator: (req) => `growth:ip:${resolveNormalizedIpKey(req)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const personalGrowthUser = createWindowLimiter({
    windowMs: limitsOverride.personalGrowthUserWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.personalGrowthUserLimit ?? 600,
    keyGenerator: (req) => {
      if (!req.auth?.userId || (typeof req.auth.userId === 'string' && req.auth.userId.trim() === '')) {
        throw new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required before user rate limiting',
        });
      }
      return `growth:user:${req.auth.userId}`;
    },
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  // direct-assignment limit — one Org Admin Direct Assignment endpoint.
  // Independent bounded stores count every request attempt; neither skips successful/failed responses.
  const directAssignmentIpLimiter = createWindowLimiter({
    windowMs: FIFTEEN_MINUTES_MS,
    limit: 120,
    keyGenerator: (req) => `direct-assignment:ip:${resolveNormalizedIpKey(req)}`,
    message: 'Too many direct assignment requests; please retry later',
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const directAssignmentOrgLimiter = createWindowLimiter({
    windowMs: FIFTEEN_MINUTES_MS,
    limit: 60,
    keyGenerator: (req) => {
      const organizationId = req.orgAssignmentAuthorization?.organizationId;
      const normalizedId = typeof organizationId === 'string' || typeof organizationId === 'number' || typeof organizationId === 'bigint'
        ? String(organizationId)
        : '';
      if (!/^[1-9]\d*$/u.test(normalizedId)) {
        throw new AppError({
          statusCode: 403,
          code: 'FORBIDDEN',
          message: 'Authorized organization context is required before rate limiting',
        });
      }
      return `direct-assignment:org:${normalizedId}`;
    },
    message: 'Too many direct assignment requests; please retry later',
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const platformAdmin = createApprovedPolicyLimiters({
    trackedStores,
    now,
    maxEntries,
    prefix: 'platform-admin-mutation',
    ipLimit: 60,
    actorLimit: 30,
    actorKey: (req) => {
      const userId = req.auth?.userId;
      if (typeof userId !== 'string' && typeof userId !== 'number' && typeof userId !== 'bigint') {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      const normalized = String(userId);
      if (!/^[1-9]\d{0,19}$/u.test(normalized)) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      return `platform-admin-mutation:actor:${normalized}`;
    },
  });
  const accountClosure = createApprovedPolicyLimiters({
    trackedStores,
    now,
    maxEntries,
    prefix: 'account-owner-closure',
    ipLimit: 10,
    actorLimit: 5,
    actorKey: (req) => {
      const userId = req.auth?.userId;
      if (typeof userId !== 'string' && typeof userId !== 'number' && typeof userId !== 'bigint') {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      const normalized = String(userId);
      if (!/^[1-9]\d{0,19}$/u.test(normalized)) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      return `account-owner-closure:actor:${normalized}`;
    },
  });

  // Appended after existing 23 stores so existing store-index contracts remain stable.
  const loginEmail = createWindowLimiter({
    windowMs: limitsOverride.loginEmailWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.loginEmailLimit ?? 25,
    skip: (req) => normalizedEmailRateLimitDigest(req.body?.email) === '',
    keyGenerator: (req) => `login:email:${normalizedEmailRateLimitDigest(req.body?.email)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const passwordResetRequestEmail = createWindowLimiter({
    windowMs: limitsOverride.resetReqEmailWindowMs ?? FIFTEEN_MINUTES_MS,
    limit: limitsOverride.resetReqEmailLimit ?? 10,
    skip: (req) => normalizedEmailRateLimitDigest(req.body?.email) === '',
    keyGenerator: (req) => `reset-req:email:${normalizedEmailRateLimitDigest(req.body?.email)}`,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  // Guessing the current password is limited exactly like the password asked for when closing an account.
  const passwordChange = createApprovedPolicyLimiters({
    trackedStores,
    now,
    maxEntries,
    prefix: 'account-owner-password',
    ipLimit: 10,
    actorLimit: 5,
    actorKey: (req) => {
      const userId = req.auth?.userId;
      if (typeof userId !== 'string' && typeof userId !== 'number' && typeof userId !== 'bigint') {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      const normalized = String(userId);
      if (!/^[1-9]\d{0,19}$/u.test(normalized)) {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      return `account-owner-password:actor:${normalized}`;
    },
  });

  async function shutdown() {
    for (const store of trackedStores) {
      if (typeof store.shutdown === 'function') {
        await store.shutdown();
      }
    }
  }

  return Object.freeze({
    loginIp,
    loginIpEmail,
    loginEmail,
    verifyEmailIp,
    verifyEmailResendIp,
    verifyEmailResendIpEmail,
    registerIp,
    passwordResetRequestIp,
    passwordResetRequestIpEmail,
    passwordResetRequestEmail,
    passwordResetConfirmIp,
    refreshIp,
    refreshIpTokenPrefix,
    logoutIp,
    logoutAllIp,
    meContextsIp,
    meContextsUser,
    personalGrowthIp,
    personalGrowthUser,
    directAssignmentIpLimiter,
    directAssignmentOrgLimiter,
    platformAdminIpLimiter: platformAdmin.ip,
    platformAdminActorLimiter: platformAdmin.actor,
    accountClosureIpLimiter: accountClosure.ip,
    accountClosureActorLimiter: accountClosure.actor,
    passwordChangeIpLimiter: passwordChange.ip,
    passwordChangeActorLimiter: passwordChange.actor,
    trackedStores: Object.freeze([...trackedStores]),
    shutdown,
  });
}

function wrapFailClosedStoreError(limiter, { windowMs, message }) {
  const fallbackRetryAfter = String(Math.max(1, Math.ceil(windowMs / 1000)));
  return function failClosedRl4Middleware(req, res, next) {
    return limiter(req, res, (err) => {
      if (!err) return next();
      if (err instanceof AppError) return next(err);
      return next(
        new AppError({
          statusCode: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          headers: { 'Retry-After': fallbackRetryAfter },
          cause: err,
        }),
      );
    });
  };
}

/**
 * Create approved education-read rate limiters using express-rate-limit + BoundedMemoryStore (10,000 maxEntries).
 * - rl4Ip: 120 req / 15m per socket peer IP (runs BEFORE authenticateMiddleware; ignores X-Forwarded-For when TRUST_PROXY=false).
 * - rl4User: 60 req / 15m per trusted req.auth.userId (runs AFTER authenticateMiddleware; fails closed if missing).
 * - rl4PublicIp: 120 req / 15m per socket peer IP (separate store/bucket for public education-read routes without user identity).
 * Store saturation and unexpected store errors fail closed with 429 RATE_LIMIT_EXCEEDED + Retry-After.
 */
export function createRl4RateLimiters({
  limitsOverride = {},
  maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  now = () => new Date(),
} = {}) {
  const trackedStores = [];
  const defaultMessage = 'Too many education report requests; please retry later';

  const rl4IpWindowMs = limitsOverride.rl4IpWindowMs ?? FIFTEEN_MINUTES_MS;
  const rl4IpRaw = createWindowLimiter({
    windowMs: rl4IpWindowMs,
    limit: limitsOverride.rl4IpLimit ?? 120,
    keyGenerator: (req) => `rl4:ip:${resolveNormalizedIpKey(req)}`,
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const rl4UserWindowMs = limitsOverride.rl4UserWindowMs ?? FIFTEEN_MINUTES_MS;
  const rl4UserRaw = createWindowLimiter({
    windowMs: rl4UserWindowMs,
    limit: limitsOverride.rl4UserLimit ?? 60,
    keyGenerator: (req) => {
      const rawUserId = req.auth?.userId;
      const normalizedUserId =
        typeof rawUserId === 'string' || typeof rawUserId === 'number' || typeof rawUserId === 'bigint'
          ? String(rawUserId).trim()
          : '';
      if (!normalizedUserId || !/^[1-9]\d*$/u.test(normalizedUserId)) {
        throw new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required before user rate limiting',
        });
      }
      return `rl4:user:${normalizedUserId}`;
    },
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const rl4PublicIpWindowMs = limitsOverride.rl4PublicIpWindowMs ?? FIFTEEN_MINUTES_MS;
  const rl4PublicIpRaw = createWindowLimiter({
    windowMs: rl4PublicIpWindowMs,
    limit: limitsOverride.rl4PublicIpLimit ?? 120,
    keyGenerator: (req) => `rl4-public:ip:${resolveNormalizedIpKey(req)}`,
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  async function shutdown() {
    for (const store of trackedStores) {
      if (typeof store.shutdown === 'function') {
        await store.shutdown();
      }
    }
  }

  return Object.freeze({
    rl4Ip: wrapFailClosedStoreError(rl4IpRaw, { windowMs: rl4IpWindowMs, message: defaultMessage }),
    rl4User: wrapFailClosedStoreError(rl4UserRaw, { windowMs: rl4UserWindowMs, message: defaultMessage }),
    rl4PublicIp: wrapFailClosedStoreError(rl4PublicIpRaw, { windowMs: rl4PublicIpWindowMs, message: defaultMessage }),
    trackedStores: Object.freeze([...trackedStores]),
    shutdown,
  });
}

/**
 * Create provisional AI endpoint rate limiters backed by BoundedMemoryStore (10,000 maxEntries).
 * STATUS: PROVISIONAL / BENCHMARK-GATED.
 */
export function createAiRateLimiters({
  limitsOverride = {},
  maxEntries = DEFAULT_RATE_LIMIT_MAX_ENTRIES,
  now = () => new Date(),
} = {}) {
  const trackedStores = [];
  const defaultMessage = 'Too many AI requests; please retry later';

  const marketInterpretWindowMs = limitsOverride.marketInterpretWindowMs ?? FIFTEEN_MINUTES_MS;
  const marketInterpretIpRaw = createWindowLimiter({
    windowMs: marketInterpretWindowMs,
    limit: limitsOverride.marketInterpretIpLimit ?? 30,
    keyGenerator: (req) => `ai-uc02:ip:${resolveNormalizedIpKey(req)}`,
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const taxonomySuggestIpWindowMs = limitsOverride.taxonomySuggestIpWindowMs ?? FIFTEEN_MINUTES_MS;
  const taxonomySuggestIpRaw = createWindowLimiter({
    windowMs: taxonomySuggestIpWindowMs,
    limit: limitsOverride.taxonomySuggestIpLimit ?? 30,
    keyGenerator: (req) => `ai-uc01:ip:${resolveNormalizedIpKey(req)}`,
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  const taxonomySuggestActorWindowMs = limitsOverride.taxonomySuggestActorWindowMs ?? FIFTEEN_MINUTES_MS;
  const taxonomySuggestActorRaw = createWindowLimiter({
    windowMs: taxonomySuggestActorWindowMs,
    limit: limitsOverride.taxonomySuggestActorLimit ?? 30,
    keyGenerator: (req) => {
      const rawUserId = req.auth?.userId;
      const normalizedUserId =
        typeof rawUserId === 'string' || typeof rawUserId === 'number' || typeof rawUserId === 'bigint'
          ? String(rawUserId).trim()
          : '';
      if (!normalizedUserId || !/^[1-9]\d*$/u.test(normalizedUserId)) {
        throw new AppError({
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Authentication required before AI rate limiting',
        });
      }
      return `ai-uc01:actor:${normalizedUserId}`;
    },
    message: defaultMessage,
    storesToTrack: trackedStores,
    maxEntries,
    now,
  });

  async function shutdown() {
    for (const store of trackedStores) {
      if (typeof store.shutdown === 'function') {
        await store.shutdown();
      }
    }
  }

  return Object.freeze({
    aiMarketInterpretIpLimiter: wrapFailClosedStoreError(marketInterpretIpRaw, {
      windowMs: marketInterpretWindowMs,
      message: defaultMessage,
    }),
    aiTaxonomySuggestIpLimiter: wrapFailClosedStoreError(taxonomySuggestIpRaw, {
      windowMs: taxonomySuggestIpWindowMs,
      message: defaultMessage,
    }),
    aiTaxonomySuggestActorLimiter: wrapFailClosedStoreError(taxonomySuggestActorRaw, {
      windowMs: taxonomySuggestActorWindowMs,
      message: defaultMessage,
    }),
    trackedStores: Object.freeze([...trackedStores]),
    shutdown,
  });
}
