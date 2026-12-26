import { AppError } from '../../shared/errors/app-error.js';
import {
  AiAdapterErrorCodes,
  attachAiMeta,
  extractAiMeta,
  mapAdapterCodeToLogStatus,
  sanitizeTelemetryIdentifier,
} from './ai-adapter-errors.js';
import { AiUc01InputSchema, validateAiUc01Output } from './uc01-taxonomy-output.js';

export { extractAiMeta };

function manualReview(reason, terms, aiMeta = null) {
  const payload = Object.freeze({
    status: 'MANUAL_REVIEW_REQUIRED',
    reason,
    terms: Object.freeze([...terms]),
    suggestions: Object.freeze([]),
  });
  return aiMeta ? attachAiMeta(payload, aiMeta) : payload;
}

/**
 * Disabled taxonomy-suggestion AI adapter used when AI_PROVIDER_MODE=disabled (or unauthorized live_api).
 * Never calls a network endpoint and never invents suggestions.
 */
export function createDisabledAiUc01Adapter({
  reasonCode = AiAdapterErrorCodes.AI_DISABLED,
  modelName = 'disabled',
} = {}) {
  return Object.freeze({
    mode: 'disabled',
    providerName: 'disabled',
    modelName,
    reasonCode,
    async generate() {
      const err = new Error('AI-UC-01 is disabled');
      err.code = reasonCode;
      throw err;
    },
  });
}

/**
 * A deterministic fixture adapter. It never invents a taxonomy decision: every
 * response must be supplied as an explicit fixture, otherwise the caller falls
 * back to manual review. This adapter is suitable for offline development only.
 */
export function createMockDeterministicAiUc01Adapter({ fixtures = [] } = {}) {
  const byTerm = new Map();
  for (const item of fixtures) {
    if (!item || typeof item.rawTerm !== 'string' || byTerm.has(item.rawTerm)) {
      throw new TypeError('AI-UC-01 mock fixtures require unique rawTerm values');
    }
    byTerm.set(item.rawTerm, item);
  }
  return Object.freeze({
    mode: 'mock_deterministic',
    providerName: 'mock_deterministic',
    modelName: 'taxonomy-suggest-v1',
    async generate({ terms }) {
      if (!Array.isArray(terms) || terms.some((term) => !byTerm.has(term))) return null;
      return Object.freeze({ items: terms.map((term) => byTerm.get(term)) });
    },
  });
}

function normalizeAdapterResult(raw, adapter) {
  if (raw === null || raw === undefined) {
    return { output: null, telemetry: null };
  }
  if (typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, 'output')) {
    return {
      output: raw.output,
      telemetry: {
        providerName: sanitizeTelemetryIdentifier(raw.telemetry?.providerName ?? adapter.providerName ?? adapter.mode, 'mock_deterministic', 64),
        modelName: sanitizeTelemetryIdentifier(raw.telemetry?.modelName ?? adapter.modelName, 'taxonomy-suggest-v1', 100),
        promptTokens: Number.isInteger(raw.telemetry?.promptTokens) ? raw.telemetry.promptTokens : null,
        completionTokens: Number.isInteger(raw.telemetry?.completionTokens) ? raw.telemetry.completionTokens : null,
      },
    };
  }
  return {
    output: raw,
    telemetry: {
      providerName: sanitizeTelemetryIdentifier(adapter.providerName ?? adapter.mode, 'mock_deterministic', 64),
      modelName: sanitizeTelemetryIdentifier(adapter.modelName, 'taxonomy-suggest-v1', 100),
      promptTokens: null,
      completionTokens: null,
    },
  };
}

function buildSafeFailureReason(adapter, err) {
  if (err?.code && Object.prototype.hasOwnProperty.call(AiAdapterErrorCodes, err.code)) {
    return err.code;
  }
  if (adapter?.reasonCode && Object.prototype.hasOwnProperty.call(AiAdapterErrorCodes, adapter.reasonCode)) {
    return adapter.reasonCode;
  }
  return adapter?.mode === 'local_ollama' ? AiAdapterErrorCodes.LOCAL_RUNTIME_UNAVAILABLE : 'ADAPTER_UNAVAILABLE';
}

/**
 * Orchestrate taxonomy-suggestion AI only after live Platform Admin authorization. The
 * catalog is loaded after authorization, client-provided catalog data is never
 * accepted, and this module has no write, private-context, or auto-approval
 * dependency. Optional invocationLogger records minimal status/latency/token
 * metadata to ai_invocation_logs with zero prompt or PII payload.
 */
export function createAiUc01Gateway({
  authorizePlatformAdmin,
  loadCanonicalCatalog,
  adapter,
  fallbackAdapter = null,
  invocationLogger = null,
  now = () => Date.now(),
} = {}) {
  if (typeof authorizePlatformAdmin !== 'function' || typeof loadCanonicalCatalog !== 'function') {
    throw new Error('AI-UC-01 gateway requires live authorization and canonical catalog loaders');
  }
  if (!adapter || typeof adapter.generate !== 'function') {
    throw new Error('AI-UC-01 gateway requires an explicitly selected adapter');
  }
  if (fallbackAdapter !== null && typeof fallbackAdapter?.generate !== 'function') {
    throw new Error('AI-UC-01 fallback adapter must implement generate');
  }
  if (invocationLogger !== null && typeof invocationLogger?.record !== 'function') {
    throw new Error('AI-UC-01 invocation logger must implement record');
  }

  return Object.freeze({
    async suggest({ actorUserId, requestId, terms, signal } = {}) {
      if (typeof actorUserId !== 'string' && typeof actorUserId !== 'number') {
        throw new AppError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Authentication is required' });
      }
      if (!Array.isArray(terms) || terms.length < 1 || terms.length > 50
        || terms.some((term) => typeof term !== 'string' || term.trim() !== term || term.length < 1 || term.length > 120)) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'AI-UC-01 terms are invalid' });
      }
      if (new Set(terms).size !== terms.length) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'AI-UC-01 terms must be unique' });
      }
      if (!AiUc01InputSchema.shape.requestId.safeParse(requestId).success) {
        throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'AI-UC-01 request identifier is invalid' });
      }

      await authorizePlatformAdmin(actorUserId, requestId);
      const start = now();
      const adapterMode = adapter.mode ?? 'injected';
      let logStatus = 'success';
      let telemetry = {
        providerName: sanitizeTelemetryIdentifier(adapter.providerName ?? adapterMode, 'mock_deterministic', 64),
        modelName: sanitizeTelemetryIdentifier(adapter.modelName, 'taxonomy-suggest-v1', 100),
        promptTokens: null,
        completionTokens: null,
      };
      let result;

      async function tryFallback(parsedInput, fallbackReason) {
        if (!fallbackAdapter || fallbackReason === AiAdapterErrorCodes.CLIENT_CANCELLED) {
          return null;
        }
        try {
          const fbRaw = await fallbackAdapter.generate(Object.freeze(parsedInput));
          const { output: fbOutput } = normalizeAdapterResult(fbRaw, fallbackAdapter);
          if (!fbOutput) return null;
          const fbValidation = validateAiUc01Output({ input: parsedInput, output: fbOutput });
          if (!fbValidation.ok) return null;
          const payload = Object.freeze({
            status: 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW',
            requestId,
            adapterMode: 'fallback_deterministic',
            fallbackReason,
            suggestions: fbValidation.data.items,
          });
          return attachAiMeta(payload, {
            mode: 'fallback_deterministic',
            provider: 'mock_deterministic',
            model: sanitizeTelemetryIdentifier(fallbackAdapter.modelName, 'taxonomy-suggest-v1', 100),
            fallbackReason,
          });
        } catch {
          return null;
        }
      }

      let canonicalCatalog;
      try {
        canonicalCatalog = await loadCanonicalCatalog();
      } catch {
        logStatus = 'error';
        result = manualReview('CANONICAL_CATALOG_UNAVAILABLE', terms, {
          mode: 'fallback_deterministic',
          provider: telemetry.providerName,
          model: telemetry.modelName,
          fallbackReason: 'CANONICAL_CATALOG_UNAVAILABLE',
        });
      }

      if (!result) {
        const input = { requestId, terms, canonicalCatalog };
        const parsed = AiUc01InputSchema.safeParse(input);
        if (!parsed.success) {
          logStatus = 'validation_failed';
          result = manualReview('INPUT_CONTEXT_REJECTED', terms, {
            mode: 'fallback_deterministic',
            provider: telemetry.providerName,
            model: telemetry.modelName,
            fallbackReason: 'INPUT_CONTEXT_REJECTED',
          });
        } else {
          let rawOutput;
          let adapterError = null;
          try {
            rawOutput = await adapter.generate(Object.freeze(parsed.data), { signal });
          } catch (err) {
            adapterError = err;
          }

          if (adapterError) {
            const safeReason = buildSafeFailureReason(adapter, adapterError);
            logStatus = mapAdapterCodeToLogStatus(safeReason);
            const fallbackResult = adapterMode === 'local_ollama'
              ? await tryFallback(parsed.data, safeReason)
              : null;
            result = fallbackResult ?? manualReview(safeReason, terms, {
              mode: adapterMode === 'disabled' ? 'disabled' : 'fallback_deterministic',
              provider: telemetry.providerName,
              model: telemetry.modelName,
              fallbackReason: safeReason,
            });
          } else {
            const normalized = normalizeAdapterResult(rawOutput, adapter);
            if (normalized.telemetry) {
              telemetry = normalized.telemetry;
            }
            if (normalized.output === null || normalized.output === undefined) {
              logStatus = 'fallback_deterministic';
              result = manualReview('NO_DETERMINISTIC_FIXTURE', terms, {
                mode: 'fallback_deterministic',
                provider: telemetry.providerName,
                model: telemetry.modelName,
                fallbackReason: 'NO_DETERMINISTIC_FIXTURE',
              });
            } else {
              const validation = validateAiUc01Output({ input: parsed.data, output: normalized.output });
              if (!validation.ok) {
                logStatus = 'validation_failed';
                const reason = adapterMode === 'local_ollama' ? AiAdapterErrorCodes.VALIDATION_FAILED : 'OUTPUT_REJECTED';
                const fallbackResult = adapterMode === 'local_ollama'
                  ? await tryFallback(parsed.data, reason)
                  : null;
                result = fallbackResult ?? manualReview(reason, terms, {
                  mode: 'fallback_deterministic',
                  provider: telemetry.providerName,
                  model: telemetry.modelName,
                  fallbackReason: reason,
                });
              } else {
                // Answers read from the catalogue must not be presented as model output.
                const shownMode = rawOutput?.usedModel === false ? 'mock_deterministic' : adapterMode;
                const payload = Object.freeze({
                  status: 'SUGGESTIONS_READY_FOR_HUMAN_REVIEW',
                  requestId,
                  adapterMode: shownMode,
                  suggestions: validation.data.items,
                });
                result = attachAiMeta(payload, {
                  mode: shownMode,
                  provider: telemetry.providerName,
                  model: telemetry.modelName,
                });
              }
            }
          }
        }
      }

      if (invocationLogger !== null) {
        try {
          await invocationLogger.record(
            {
              requestId,
              actorUserId: actorUserId == null ? null : String(actorUserId),
              status: logStatus,
              latencyMs: Math.max(0, now() - start),
              providerMode: adapterMode,
            },
            telemetry,
          );
        } catch {
          return manualReview('INVOCATION_LOG_UNAVAILABLE', terms, {
            mode: 'fallback_deterministic',
            provider: telemetry.providerName,
            model: telemetry.modelName,
            fallbackReason: 'INVOCATION_LOG_UNAVAILABLE',
          });
        }
      }

      return result;
    },
  });
}
