import { lookup as defaultDnsLookup } from 'node:dns/promises';
import { freemem as defaultFreemem } from 'node:os';
import { AiAdapterErrorCodes } from './ai-adapter-errors.js';

const NON_LOOPBACK_DNS_SYMBOL = Symbol('non_loopback_dns');

const LOOPBACK_IPV4_REGEX = /^127\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u;

function normalizeLoopbackAddress(address) {
  if (typeof address !== 'string') return null;
  const normalized = address.trim().toLowerCase();
  if (LOOPBACK_IPV4_REGEX.test(normalized)) {
    return { family: 4, literal: normalized };
  }
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (LOOPBACK_IPV4_REGEX.test(mapped)) {
      return { family: 4, literal: mapped };
    }
  }
  if (normalized === '::1') {
    return { family: 6, literal: '[::1]' };
  }
  return null;
}

async function assertLoopbackHostResolution(origin, lookupImpl) {
  const parsed = new URL(origin);
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'localhost') return origin;
  let records;
  try {
    records = await lookupImpl('localhost', { all: true });
  } catch {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI hostname failed loopback DNS resolution',
    });
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI hostname resolved to no loopback addresses',
    });
  }
  const normalizedRecords = [];
  for (const entry of records) {
    const normalized = normalizeLoopbackAddress(entry?.address);
    if (!normalized) {
      const err = new AiAdapterError({
        code: AiAdapterErrorCodes.INVALID_BASE_URL,
        readinessState: 'unavailable',
        statusCode: 500,
        message: 'Local AI hostname resolved to a non-loopback address',
      });
      err[NON_LOOPBACK_DNS_SYMBOL] = true;
      throw err;
    }
    normalizedRecords.push(normalized);
  }
  // Pin the outbound origin to the validated loopback IP literal to eliminate
  // DNS rebinding TOCTOU between resolution and fetch().
  const pinned = normalizedRecords.find((item) => item.family === 4) ?? normalizedRecords[0];
  return `http://${pinned.literal}:${parsed.port}`;
}

export const ALLOWED_LOOPBACK_HOSTS = Object.freeze(new Set(['127.0.0.1', 'localhost', '[::1]']));
export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_TIMEOUT_MS = 30_000;
export const DEFAULT_OLLAMA_MAX_CONCURRENCY = 1;
export const DEFAULT_OLLAMA_QUEUE_MAX_WAITING = 4;
export const DEFAULT_OLLAMA_MAX_RESPONSE_BYTES = 65_536;
export const DEFAULT_OLLAMA_MIN_FREE_RAM_BYTES = 1_536 * 1024 * 1024; // 1.5 GiB demo safety floor
// A model already in memory needs only working room, not the space to load it again.
export const DEFAULT_OLLAMA_MIN_FREE_RAM_WHEN_LOADED_BYTES = 512 * 1024 * 1024;

export class AiAdapterError extends Error {
  constructor({ code, readinessState = 'unavailable', statusCode = 503, message = 'Local AI request failed' }) {
    super(message);
    this.name = 'AiAdapterError';
    this.code = code;
    this.readinessState = readinessState;
    this.statusCode = statusCode;
  }
}

/**
 * Strictly validate an Ollama base URL so backend calls are permanently pinned
 * to loopback HTTP without credentials, extra paths, queries, or fragments.
 */
export function validateLoopbackBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must be a non-empty loopback HTTP URL',
    });
  }
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL is malformed',
    });
  }
  if (parsed.protocol !== 'http:') {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must use http:// protocol on loopback',
    });
  }
  if (trimmed.includes('@') || parsed.username || parsed.password) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must not contain credentials',
    });
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must target a loopback host (127.0.0.1, localhost, or [::1])',
    });
  }
  const portNum = parsed.port ? Number(parsed.port) : NaN;
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535 || portNum === 3306 || portNum === 3307) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must specify an explicit valid non-database loopback port',
    });
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_BASE_URL,
      readinessState: 'unavailable',
      statusCode: 500,
      message: 'Local AI base URL must not include a path, query, or hash',
    });
  }
  return parsed.origin;
}

/**
 * Bounded single-process execution queue enforcing:
 * - No unbounded waiting queue
 * - No unbenchmarked concurrent local LLM inference
 * - Immediate cancellation of queued callers on AbortSignal
 * - Explicit AI_BUSY overload error when saturated
 */
export function createBoundedExecutionQueue({
  maxConcurrent = DEFAULT_OLLAMA_MAX_CONCURRENCY,
  maxWaiting = DEFAULT_OLLAMA_QUEUE_MAX_WAITING,
} = {}) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 4) {
    throw new RangeError('maxConcurrent must be an integer between 1 and 4');
  }
  if (!Number.isInteger(maxWaiting) || maxWaiting < 0 || maxWaiting > 50) {
    throw new RangeError('maxWaiting must be an integer between 0 and 50');
  }

  let active = 0;
  let closed = false;
  const waiting = [];

  function releaseAndPump() {
    active -= 1;
    while (!closed && active < maxConcurrent && waiting.length > 0) {
      const next = waiting.shift();
      if (next.cleanupAbort) next.cleanupAbort();
      if (next.cancelled) continue;
      active += 1;
      next.start();
      break;
    }
  }

  function acquire(signal) {
    if (closed) {
      return Promise.reject(new AiAdapterError({
        code: AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
        readinessState: 'unavailable',
        statusCode: 503,
        message: 'Local AI queue is shutting down',
      }));
    }
    if (signal?.aborted) {
      return Promise.reject(new AiAdapterError({
        code: AiAdapterErrorCodes.CLIENT_CANCELLED,
        readinessState: 'unavailable',
        statusCode: 499,
        message: 'Client cancelled request before AI execution',
      }));
    }
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve();
    }
    if (waiting.length >= maxWaiting) {
      return Promise.reject(new AiAdapterError({
        code: AiAdapterErrorCodes.AI_BUSY,
        readinessState: 'overloaded',
        statusCode: 503,
        message: 'Local AI inference queue is full',
      }));
    }

    return new Promise((resolve, reject) => {
      const entry = {
        cancelled: false,
        cleanupAbort: null,
        start: () => resolve(),
        fail: (err) => reject(err),
      };
      if (signal && typeof signal.addEventListener === 'function') {
        const onAbort = () => {
          entry.cancelled = true;
          const idx = waiting.indexOf(entry);
          if (idx !== -1) waiting.splice(idx, 1);
          entry.fail(new AiAdapterError({
            code: AiAdapterErrorCodes.CLIENT_CANCELLED,
            readinessState: 'unavailable',
            statusCode: 499,
            message: 'Client cancelled queued AI request',
          }));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanupAbort = () => signal.removeEventListener('abort', onAbort);
      }
      waiting.push(entry);
    });
  }

  return Object.freeze({
    async run(fn, { signal } = {}) {
      await acquire(signal);
      try {
        return await fn();
      } finally {
        releaseAndPump();
      }
    },
    getStats() {
      return Object.freeze({ active, waiting: waiting.length, maxConcurrent, maxWaiting, closed });
    },
    close() {
      closed = true;
      while (waiting.length > 0) {
        const entry = waiting.shift();
        entry.cancelled = true;
        if (entry.cleanupAbort) entry.cleanupAbort();
        entry.fail(new AiAdapterError({
          code: AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
          readinessState: 'unavailable',
          statusCode: 503,
          message: 'Local AI queue closed during shutdown',
        }));
      }
    },
  });
}

async function readBodyTextWithLimit(response, maxBytes) {
  const declaredLength = response.headers?.get?.('content-length');
  if (declaredLength !== null && declaredLength !== undefined && declaredLength !== '') {
    const parsedLen = Number(declaredLength);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new AiAdapterError({
        code: AiAdapterErrorCodes.RESPONSE_TOO_LARGE,
        readinessState: 'validation_failed',
        statusCode: 502,
        message: 'Local AI response exceeded maximum allowed size',
      });
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel error after hard cap exceeded.
          }
          throw new AiAdapterError({
            code: AiAdapterErrorCodes.RESPONSE_TOO_LARGE,
            readinessState: 'validation_failed',
            statusCode: 502,
            message: 'Local AI response exceeded maximum allowed size',
          });
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks, total).toString('utf8');
  }

  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.RESPONSE_TOO_LARGE,
      readinessState: 'validation_failed',
      statusCode: 502,
      message: 'Local AI response exceeded maximum allowed size',
    });
  }
  return text;
}

function parseJsonContent(rawContent) {
  if (typeof rawContent !== 'string' || rawContent.trim() === '') {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.EMPTY_OUTPUT,
      readinessState: 'validation_failed',
      statusCode: 502,
      message: 'Local AI returned empty content',
    });
  }
  let candidate = rawContent.trim();
  const fencedMatch = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
  if (fencedMatch) {
    candidate = fencedMatch[1].trim();
  }
  try {
    return JSON.parse(candidate);
  } catch {
    throw new AiAdapterError({
      code: AiAdapterErrorCodes.INVALID_JSON,
      readinessState: 'validation_failed',
      statusCode: 502,
      message: 'Local AI returned invalid JSON output',
    });
  }
}

function mapFetchFailure(err, callerSignal, shutdownSignal) {
  if (err instanceof AiAdapterError) return err;
  if (callerSignal?.aborted) {
    return new AiAdapterError({
      code: AiAdapterErrorCodes.CLIENT_CANCELLED,
      readinessState: 'unavailable',
      statusCode: 499,
      message: 'Client cancelled request during AI inference',
    });
  }
  if (shutdownSignal?.aborted) {
    return new AiAdapterError({
      code: AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
      readinessState: 'unavailable',
      statusCode: 503,
      message: 'Local AI runtime is shutting down',
    });
  }
  const name = err?.name ?? '';
  if (name === 'TimeoutError' || (err?.cause && err.cause.name === 'TimeoutError')) {
    return new AiAdapterError({
      code: AiAdapterErrorCodes.TIMEOUT,
      readinessState: 'timeout',
      statusCode: 504,
      message: 'Local AI inference timed out',
    });
  }
  if (name === 'AbortError') {
    return new AiAdapterError({
      code: AiAdapterErrorCodes.CLIENT_CANCELLED,
      readinessState: 'unavailable',
      statusCode: 499,
      message: 'Local AI inference was aborted',
    });
  }
  return new AiAdapterError({
    code: AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
    readinessState: 'unavailable',
    statusCode: 503,
    message: 'Local AI runtime is unavailable',
  });
}

function toSafeTokenCount(value) {
  return Number.isInteger(value) && value >= 0 && value <= 4_294_967_295 ? value : null;
}

function matchesModelTag(availableNames, requestedModel) {
  if (!Array.isArray(availableNames)) return false;
  const target = requestedModel.toLowerCase();
  const targetWithLatest = target.includes(':') ? target : `${target}:latest`;
  return availableNames.some((entry) => {
    const name = String(entry ?? '').toLowerCase();
    return name === target || name === targetWithLatest;
  });
}

/**
 * Backend-only Ollama HTTP client using Node 24 native fetch() and AbortSignal.
 * Zero external SDK; strictly loopback-bound; zero redirect following; bounded queue & response cap.
 */
export function createLocalOllamaClient({
  baseUrl = DEFAULT_OLLAMA_BASE_URL,
  defaultModel = 'gemma3:1b-it-qat',
  timeoutMs = DEFAULT_OLLAMA_TIMEOUT_MS,
  maxConcurrent = DEFAULT_OLLAMA_MAX_CONCURRENCY,
  maxWaiting = DEFAULT_OLLAMA_QUEUE_MAX_WAITING,
  maxResponseBytes = DEFAULT_OLLAMA_MAX_RESPONSE_BYTES,
  minFreeRamBytes = 0,
  minFreeRamBytesWhenLoaded = minFreeRamBytes,
  getFreeRamBytes = defaultFreemem,
  fetchImpl = globalThis.fetch,
  lookupImpl = defaultDnsLookup,
} = {}) {
  const normalizedBaseUrl = validateLoopbackBaseUrl(baseUrl);
  if (typeof fetchImpl !== 'function') {
    throw new Error('Local Ollama client requires a fetch implementation');
  }
  if (typeof lookupImpl !== 'function') {
    throw new Error('Local Ollama client requires a DNS lookup implementation');
  }
  if (typeof getFreeRamBytes !== 'function') {
    throw new Error('Local Ollama client requires a free-memory probe function');
  }
  if (!Number.isInteger(minFreeRamBytes) || minFreeRamBytes < 0) {
    throw new RangeError('minFreeRamBytes must be a non-negative integer');
  }
  if (!Number.isInteger(minFreeRamBytesWhenLoaded) || minFreeRamBytesWhenLoaded < 0 || minFreeRamBytesWhenLoaded > minFreeRamBytes) {
    throw new RangeError('minFreeRamBytesWhenLoaded must be an integer between 0 and minFreeRamBytes');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 180_000) {
    throw new RangeError('timeoutMs must be an integer between 1000 and 180000');
  }
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 4_096 || maxResponseBytes > 524_288) {
    throw new RangeError('maxResponseBytes must be an integer between 4096 and 524288');
  }
  const queue = createBoundedExecutionQueue({ maxConcurrent, maxWaiting });
  const shutdownController = new AbortController();

  /** Whether the runtime already holds the model in memory. Any doubt counts as "no". */
  async function isModelLoaded(model, signal) {
    try {
      const signals = [shutdownController.signal, AbortSignal.timeout(2_000)];
      if (signal) signals.push(signal);
      const origin = await assertLoopbackHostResolution(validateLoopbackBaseUrl(normalizedBaseUrl), lookupImpl);
      const res = await fetchImpl(`${origin}/api/ps`, {
        method: 'GET',
        redirect: 'error',
        headers: { accept: 'application/json' },
        signal: AbortSignal.any(signals),
      });
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        return false;
      }
      const payload = JSON.parse(await readBodyTextWithLimit(res, maxResponseBytes));
      const names = Array.isArray(payload?.models) ? payload.models.map((item) => item?.name) : [];
      return matchesModelTag(names, model);
    } catch {
      return false;
    }
  }

  return Object.freeze({
    defaultModel,
    async checkReadiness({ model = defaultModel, timeoutMs: probeTimeoutMs = 2_000, signal } = {}) {
      const timeoutSignal = AbortSignal.timeout(Math.max(250, Math.min(probeTimeoutMs, 10_000)));
      const signals = [shutdownController.signal, timeoutSignal];
      if (signal) signals.push(signal);
      const combinedSignal = AbortSignal.any(signals);
      try {
        // Re-assert loopback boundary and localhost DNS resolution at call time.
        const origin = await assertLoopbackHostResolution(validateLoopbackBaseUrl(normalizedBaseUrl), lookupImpl);
        const res = await fetchImpl(`${origin}/api/tags`, {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json' },
          signal: combinedSignal,
        });
        if (!res.ok) {
          await res.body?.cancel?.().catch(() => {});
          return Object.freeze({ state: 'unavailable', model });
        }
        const raw = await readBodyTextWithLimit(res, maxResponseBytes);
        const payload = JSON.parse(raw);
        const names = Array.isArray(payload?.models) ? payload.models.map((item) => item?.name) : [];
        return Object.freeze({
          state: matchesModelTag(names, model) ? 'available' : 'model_missing',
          model,
        });
      } catch (err) {
        const mapped = mapFetchFailure(err, signal, shutdownController.signal);
        return Object.freeze({
          state: mapped.code === AiAdapterErrorCodes.TIMEOUT ? 'timeout' : 'unavailable',
          model,
        });
      }
    },

    async generateJson({
      model = defaultModel,
      systemPrompt,
      userPrompt,
      formatSchema = 'json',
      options = {},
      signal,
      timeoutMs: callTimeoutMs = timeoutMs,
    } = {}) {
      validateLoopbackBaseUrl(normalizedBaseUrl);
      if (typeof model !== 'string' || model.trim() === '') {
        throw new AiAdapterError({
          code: AiAdapterErrorCodes.MODEL_MISSING,
          readinessState: 'model_missing',
          statusCode: 503,
          message: 'Local AI model name is required',
        });
      }
      const effectiveTimeoutMs = Math.max(1_000, Math.min(callTimeoutMs, 180_000));

      return queue.run(async () => {
        if (minFreeRamBytes > 0) {
          let freeRamBytes;
          try {
            freeRamBytes = getFreeRamBytes();
          } catch {
            freeRamBytes = NaN;
          }
          const enough = Number.isFinite(freeRamBytes) && (freeRamBytes >= minFreeRamBytes
            || (freeRamBytes >= minFreeRamBytesWhenLoaded && await isModelLoaded(model, signal)));
          if (!enough) {
            throw new AiAdapterError({
              code: AiAdapterErrorCodes.AI_BUSY,
              readinessState: 'overloaded',
              statusCode: 503,
              message: 'Local AI paused due to insufficient available system memory',
            });
          }
        }
        let origin;
        try {
          origin = await assertLoopbackHostResolution(validateLoopbackBaseUrl(normalizedBaseUrl), lookupImpl);
        } catch (err) {
          if (err?.[NON_LOOPBACK_DNS_SYMBOL]) {
            throw err;
          }
          if (signal?.aborted) {
            throw new AiAdapterError({
              code: AiAdapterErrorCodes.CLIENT_CANCELLED,
              readinessState: 'unavailable',
              statusCode: 499,
              message: 'Client cancelled request during AI inference',
            });
          }
          if (shutdownController.signal.aborted) {
            throw new AiAdapterError({
              code: AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE,
              readinessState: 'unavailable',
              statusCode: 503,
              message: 'Local AI runtime is shutting down',
            });
          }
          throw err;
        }
        const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
        const signals = [shutdownController.signal, timeoutSignal];
        if (signal) signals.push(signal);
        const combinedSignal = AbortSignal.any(signals);
        let response;
        let rawText;
        try {
          response = await fetchImpl(`${origin}/api/chat`, {
            method: 'POST',
            redirect: 'error',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
            },
            body: JSON.stringify({
              model,
              stream: false,
              format: formatSchema,
              messages: [
                { role: 'system', content: String(systemPrompt ?? '') },
                { role: 'user', content: String(userPrompt ?? '') },
              ],
              options: {
                temperature: 0.1,
                num_ctx: 2048,
                num_predict: 768,
                ...options,
              },
            }),
            signal: combinedSignal,
          });
          rawText = await readBodyTextWithLimit(response, maxResponseBytes);
        } catch (err) {
          throw mapFetchFailure(err, signal, shutdownController.signal);
        }

        if (!response.ok) {
          const lower = rawText.toLowerCase();
          if (response.status === 404 || (lower.includes('model') && lower.includes('not found'))) {
            throw new AiAdapterError({
              code: AiAdapterErrorCodes.MODEL_MISSING,
              readinessState: 'model_missing',
              statusCode: 503,
              message: 'Requested local AI model is not installed',
            });
          }
          throw new AiAdapterError({
            code: AiAdapterErrorCodes.PROVIDER_ERROR,
            readinessState: 'unavailable',
            statusCode: 502,
            message: `Local AI runtime returned HTTP ${response.status}`,
          });
        }

        let envelope;
        try {
          envelope = JSON.parse(rawText);
        } catch {
          throw new AiAdapterError({
            code: AiAdapterErrorCodes.INVALID_JSON,
            readinessState: 'validation_failed',
            statusCode: 502,
            message: 'Local AI runtime returned malformed JSON envelope',
          });
        }

        const content = envelope?.message?.content;
        const parsedJson = parseJsonContent(content);

        return Object.freeze({
          json: parsedJson,
          provider: 'ollama',
          model: typeof envelope?.model === 'string' && envelope.model.trim() ? envelope.model.trim() : model,
          promptTokens: toSafeTokenCount(envelope?.prompt_eval_count),
          completionTokens: toSafeTokenCount(envelope?.eval_count),
          loadDurationNs: typeof envelope?.load_duration === 'number' ? envelope.load_duration : null,
          evalDurationNs: typeof envelope?.eval_duration === 'number' ? envelope.eval_duration : null,
          totalDurationNs: typeof envelope?.total_duration === 'number' ? envelope.total_duration : null,
        });
      }, { signal });
    },

    getQueueStats: () => queue.getStats(),
    close() {
      shutdownController.abort();
      queue.close();
    },
  });
}
