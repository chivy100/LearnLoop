/**
 * Canonical safe error/reason codes shared by Local Ollama adapters and AI gateways.
 * Never expose URLs, filesystem paths, prompts, or raw provider messages.
 */
export const AiAdapterErrorCodes = Object.freeze({
  INVALID_BASE_URL: 'INVALID_BASE_URL',
  LOCAL_RUNTIME_UNAVAILABLE: 'LOCAL_RUNTIME_UNAVAILABLE',
  MODEL_MISSING: 'MODEL_MISSING',
  TIMEOUT: 'TIMEOUT',
  CLIENT_CANCELLED: 'CLIENT_CANCELLED',
  AI_BUSY: 'AI_BUSY',
  INVALID_JSON: 'INVALID_JSON',
  EMPTY_OUTPUT: 'EMPTY_OUTPUT',
  RESPONSE_TOO_LARGE: 'RESPONSE_TOO_LARGE',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  AI_DISABLED: 'AI_DISABLED',
  LIVE_API_NOT_AUTHORIZED: 'LIVE_API_NOT_AUTHORIZED',
});

const aiMetaByTarget = new WeakMap();

/**
 * Associate metadata describing the AI execution mode and safe fallback reason
 * via a WeakMap so HTTP controllers can emit `meta.ai` even for frozen objects
 * without mutating them or disturbing plain-object assertions in unit tests.
 */
export function attachAiMeta(target, meta) {
  if (target && typeof target === 'object' && meta && typeof meta === 'object') {
    aiMetaByTarget.set(target, Object.freeze({ ...meta }));
  }
  return target;
}

export function extractAiMeta(result) {
  return result && typeof result === 'object' ? aiMetaByTarget.get(result) ?? null : null;
}

/**
 * Map a safe adapter failure code to the exact allowed MySQL ENUM value on
 * `ai_invocation_logs.status`:
 * ENUM('success','fallback_deterministic','timeout','validation_failed','budget_blocked','error').
 */
export function mapAdapterCodeToLogStatus(code) {
  switch (code) {
    case AiAdapterErrorCodes.TIMEOUT:
      return 'timeout';
    case AiAdapterErrorCodes.AI_BUSY:
      return 'budget_blocked';
    case AiAdapterErrorCodes.INVALID_JSON:
    case AiAdapterErrorCodes.EMPTY_OUTPUT:
    case AiAdapterErrorCodes.RESPONSE_TOO_LARGE:
    case AiAdapterErrorCodes.VALIDATION_FAILED:
      return 'validation_failed';
    case AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE:
    case AiAdapterErrorCodes.MODEL_MISSING:
    case AiAdapterErrorCodes.CLIENT_CANCELLED:
    case AiAdapterErrorCodes.AI_DISABLED:
    case AiAdapterErrorCodes.LIVE_API_NOT_AUTHORIZED:
      return 'fallback_deterministic';
    case AiAdapterErrorCodes.PROVIDER_ERROR:
    case AiAdapterErrorCodes.INVALID_BASE_URL:
      return 'error';
    default:
      return 'fallback_deterministic';
  }
}

export function sanitizeTelemetryIdentifier(raw, fallback, maxLen) {
  const cleaned = String(raw ?? '')
    .replace(/[^\x20-\x7E]/gu, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}
