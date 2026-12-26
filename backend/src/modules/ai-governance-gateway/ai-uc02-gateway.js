import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AiAdapterErrorCodes,
  attachAiMeta,
  extractAiMeta,
  mapAdapterCodeToLogStatus,
  sanitizeTelemetryIdentifier,
} from './ai-adapter-errors.js';

export { extractAiMeta };

const GEOGRAPHY_LABELS_VI = Object.freeze({
  vn_onsite_hybrid: 'Việt Nam (tại chỗ / hybrid)',
  vn_eligible_remote: 'Từ xa (chấp nhận Việt Nam)',
  international_labeled: 'Quốc tế',
  all_v1_separated: 'Nhiều khu vực (thống kê gộp)',
});

const metricSchema = z.object({ label: z.string().trim().min(1).max(120), count: z.number().int().nonnegative(), ratioPct: z.string().max(16) }).strict();
const snapshotSchema = z.object({
  reportPeriod: z.string().min(1).max(80), geography: z.string().min(1).max(80), itDomain: z.literal('IT_V1'),
  sampleSize: z.number().int().nonnegative(), realCount: z.number().int().nonnegative(), syntheticCount: z.number().int().nonnegative(), unknownFreshnessCount: z.number().int().nonnegative(),
  topMetrics: z.array(metricSchema).max(25),
}).strict();
const inputSchema = z.object({ requestId: z.string().uuid(), snapshot: snapshotSchema }).strict();
const outputSchema = z.object({
  summaryParagraphs: z.array(z.string().trim().min(1).max(800)).min(1).max(4),
  keyHighlights: z.array(z.string().trim().min(1).max(400)).min(1).max(5),
  provenanceReminders: z.array(z.string().trim().min(1).max(400)).min(1).max(4),
  citedNumbers: z.array(z.number().finite().nonnegative()).max(50),
  containsSyntheticWarning: z.boolean(), containsHiringDisclaimer: z.boolean(),
}).strict();

const HIRING_DISCLAIMER = 'Job postings do not equal hiring or total market employment.';
const HIRING_DISCLAIMER_VI = 'Số lượng tin tuyển dụng không đồng nghĩa với số lượt tuyển thực tế hay tổng nhu cầu lao động toàn thị trường.';
const SYNTHETIC_WARNING = 'Synthetic/demo data is included in this sample.';
const SYNTHETIC_WARNING_VI = 'Mẫu dữ liệu này có bao gồm dữ liệu mô phỏng (synthetic/demo).';
const FALLBACK = 'Phần diễn giải hiện tạm thời không khả dụng. Vui lòng tham khảo các số liệu thống kê và thông tin nguồn gốc bên dưới.';
const allText = (output) => [...output.summaryParagraphs, ...output.keyHighlights, ...output.provenanceReminders].join(' ');

const FULLWIDTH_DIGIT_REGEX = /[０-９]/u;
const SCIENTIFIC_NUMBER_REGEX = /(?<![A-Za-z0-9])\d+(?:\.\d+)?[eE][+-]?\d+(?![A-Za-z0-9])/u;
const SIGNED_NEGATIVE_NUMBER_REGEX = /(?<![A-Za-z0-9])[-\u2212\uFF0D]\s*\d+/u;
const AMBIGUOUS_LOCALE_NUMBER_REGEX = /\d{1,3}(?:[.,]\d{3})+(?!\d)|\d+,\d+/u;

function extractNumericTokens(text) {
  const nums = [];
  for (const match of String(text ?? '').matchAll(/\d+(?:\.\d+)?/gu)) {
    const val = Number(match[0]);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function allowedNumbers(snapshot) {
  const numbers = new Set([snapshot.sampleSize, snapshot.realCount, snapshot.syntheticCount, snapshot.unknownFreshnessCount]);
  for (const item of snapshot.topMetrics) {
    numbers.add(item.count);
    for (const val of extractNumericTokens(item.ratioPct)) numbers.add(val);
  }
  return numbers;
}

function stripVerbatimMetadata(text, snapshot) {
  let scrubbed = String(text ?? '');
  // Replace longer metadata labels first so exact dates/names (e.g., "2026-01-01–2026-01-31", "Python 3")
  // are exempted verbatim without leaking individual numbers like "31" or "2026" into prose.
  const exactLiterals = [
    snapshot.reportPeriod,
    snapshot.geography,
    ...snapshot.topMetrics.map((item) => item.label),
  ]
    .filter((value) => typeof value === 'string' && value.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const literal of exactLiterals) {
    scrubbed = scrubbed.split(literal).join(' ');
  }
  return scrubbed;
}

function validateGrounding(snapshot, output) {
  const text = allText(output);
  const strictAllowed = allowedNumbers(snapshot);
  if (output.citedNumbers.some((value) => !strictAllowed.has(value))) return false;

  const scrubbedText = stripVerbatimMetadata(text, snapshot);
  if (
    FULLWIDTH_DIGIT_REGEX.test(scrubbedText)
    || SCIENTIFIC_NUMBER_REGEX.test(scrubbedText)
    || SIGNED_NEGATIVE_NUMBER_REGEX.test(scrubbedText)
    || AMBIGUOUS_LOCALE_NUMBER_REGEX.test(scrubbedText)
  ) {
    return false;
  }
  if (extractNumericTokens(scrubbedText).some((value) => !strictAllowed.has(value))) return false;
  const hasHiringDisclaimer = text.includes(HIRING_DISCLAIMER_VI) || text.includes(HIRING_DISCLAIMER);
  const hasSyntheticWarning = text.includes(SYNTHETIC_WARNING_VI) || text.includes(SYNTHETIC_WARNING);
  if (!output.containsHiringDisclaimer || !hasHiringDisclaimer) return false;
  if (snapshot.syntheticCount > 0 && (!output.containsSyntheticWarning || !hasSyntheticWarning)) return false;
  if (snapshot.syntheticCount === 0 && (output.containsSyntheticWarning || hasSyntheticWarning)) return false;
  return true;
}

export function createDisabledAiUc02Adapter({
  reasonCode = AiAdapterErrorCodes.AI_DISABLED,
  modelName = 'disabled',
} = {}) {
  return Object.freeze({
    mode: 'disabled',
    providerName: 'disabled',
    modelName,
    reasonCode,
    async generate() {
      const err = new Error('AI-UC-02 is disabled');
      err.code = reasonCode;
      throw err;
    },
  });
}

export function createMockDeterministicAiUc02Adapter() {
  return Object.freeze({
    mode: 'mock_deterministic',
    providerName: 'mock_deterministic',
    modelName: 'market-summary-v1',
    async generate({ snapshot }) {
      const firstMetric = snapshot.topMetrics[0];
      const secondMetric = snapshot.topMetrics[1];
      const sampleCaveat = snapshot.sampleSize <= 10
        ? ' Vì cỡ mẫu nhỏ, không nên khái quát các con số này cho toàn bộ thị trường IT.'
        : '';
      const freshnessCaution = snapshot.sampleSize > 0
        && snapshot.unknownFreshnessCount > 0
        && snapshot.unknownFreshnessCount * 4 >= snapshot.sampleSize
        ? ' Một tỷ lệ đáng kể bản ghi chưa có ngày cập nhật độ mới được xác minh; hãy xem đây là dữ liệu tĩnh tại thời điểm ghi nhận.'
        : '';
      const keyHighlights = firstMetric
        ? [
          `${firstMetric.label}: ${firstMetric.count} tin (${String(firstMetric.ratioPct).trim().replace(/\s*%+$/u, '')}%).`,
          ...(secondMetric ? [`${secondMetric.label}: ${secondMetric.count} tin (${String(secondMetric.ratioPct).trim().replace(/\s*%+$/u, '')}%).`] : []),
        ]
        : ['Chưa có chỉ số tổng hợp hàng đầu (top metric) trong ảnh chụp báo cáo này.'];
      return Object.freeze({
        summaryParagraphs: [
          `Đây là bản diễn giải chỉ đọc từ báo cáo thị trường IT cho giai đoạn ${snapshot.reportPeriod} tại phạm vi ${GEOGRAPHY_LABELS_VI[snapshot.geography] ?? snapshot.geography}. Báo cáo ghi nhận ${snapshot.sampleSize} tin tuyển dụng trong mẫu dữ liệu.${sampleCaveat}`,
          `${HIRING_DISCLAIMER_VI}${snapshot.syntheticCount > 0 ? ` ${SYNTHETIC_WARNING_VI}` : ''}`,
        ],
        keyHighlights,
        provenanceReminders: [
          `Mẫu gồm ${snapshot.realCount} bản ghi thực và ${snapshot.syntheticCount} bản ghi mô phỏng; ${snapshot.unknownFreshnessCount} bản ghi chưa rõ độ mới.${freshnessCaution}`,
        ],
        citedNumbers: [...new Set([
          snapshot.sampleSize,
          snapshot.realCount,
          snapshot.syntheticCount,
          snapshot.unknownFreshnessCount,
          ...(firstMetric ? [firstMetric.count, ...extractNumericTokens(firstMetric.ratioPct)] : []),
          ...(secondMetric ? [secondMetric.count, ...extractNumericTokens(secondMetric.ratioPct)] : []),
        ])],
        containsSyntheticWarning: snapshot.syntheticCount > 0,
        containsHiringDisclaimer: true,
      });
    },
  });
}

function normalizeAdapterResult(raw, adapter) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, 'output')) {
    return {
      output: raw.output,
      telemetry: {
        providerName: sanitizeTelemetryIdentifier(raw.telemetry?.providerName ?? adapter.providerName ?? adapter.mode, 'mock_deterministic', 64),
        modelName: sanitizeTelemetryIdentifier(raw.telemetry?.modelName ?? adapter.modelName, 'market-summary-v1', 100),
        promptTokens: Number.isInteger(raw.telemetry?.promptTokens) ? raw.telemetry.promptTokens : null,
        completionTokens: Number.isInteger(raw.telemetry?.completionTokens) ? raw.telemetry.completionTokens : null,
      },
    };
  }
  return {
    output: raw,
    telemetry: {
      providerName: sanitizeTelemetryIdentifier(adapter.providerName ?? adapter.mode, 'mock_deterministic', 64),
      modelName: sanitizeTelemetryIdentifier(adapter.modelName, 'market-summary-v1', 100),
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

/** Provider-neutral report-interpretation AI Gateway. It accepts only a deterministic aggregate snapshot,
 * validates output (including prose numeric grounding) against that snapshot, and writes
 * one minimal invocation record without prompt or PII payload. */
export function createAiUc02Gateway({
  adapter,
  fallbackAdapter = null,
  invocationLogger,
  now = () => Date.now(),
  requestIdFactory = randomUUID,
} = {}) {
  if (!adapter || typeof adapter.generate !== 'function') throw new Error('AI-UC-02 requires an explicitly selected Gateway adapter');
  if (fallbackAdapter !== null && typeof fallbackAdapter?.generate !== 'function') throw new Error('AI-UC-02 fallback adapter must implement generate');
  if (typeof invocationLogger?.record !== 'function') throw new Error('AI-UC-02 requires a minimal-PII invocation logger');

  return Object.freeze({
    async interpret({ snapshot, requestId = requestIdFactory(), actorUserId = null, signal } = {}) {
      const adapterMode = adapter.mode ?? 'injected';
      let telemetry = {
        providerName: sanitizeTelemetryIdentifier(adapter.providerName ?? adapterMode, 'mock_deterministic', 64),
        modelName: sanitizeTelemetryIdentifier(adapter.modelName, 'market-summary-v1', 100),
        promptTokens: null,
        completionTokens: null,
      };
      const parsed = inputSchema.safeParse({ requestId, snapshot });
      if (!parsed.success) {
        return attachAiMeta(
          { status: 'fallback_deterministic', reason: 'INPUT_REJECTED', message: FALLBACK },
          { mode: 'fallback_deterministic', provider: telemetry.providerName, model: telemetry.modelName, fallbackReason: 'INPUT_REJECTED' },
        );
      }

      async function buildFallbackSummary(reasonCode) {
        if (!fallbackAdapter || reasonCode === AiAdapterErrorCodes.CLIENT_CANCELLED) return null;
        try {
          const fbRaw = await fallbackAdapter.generate(Object.freeze({ taskType: 'AI_UC_02_MARKET', ...parsed.data }));
          const { output: fbOutput } = normalizeAdapterResult(fbRaw, fallbackAdapter);
          const validated = outputSchema.safeParse(fbOutput);
          if (!validated.success || !validateGrounding(parsed.data.snapshot, validated.data)) return null;
          return validated.data;
        } catch {
          return null;
        }
      }

      const start = now();
      let outcome = 'success';
      let data;
      try {
        const raw = await adapter.generate(Object.freeze({ taskType: 'AI_UC_02_MARKET', ...parsed.data }), { signal });
        const normalized = normalizeAdapterResult(raw, adapter);
        if (normalized.telemetry) telemetry = normalized.telemetry;
        const candidate = outputSchema.safeParse(normalized.output);
        if (!candidate.success || !validateGrounding(parsed.data.snapshot, candidate.data)) {
          outcome = 'validation_failed';
          const reason = adapterMode === 'local_ollama' ? AiAdapterErrorCodes.VALIDATION_FAILED : 'OUTPUT_REJECTED';
          const fallbackSummary = adapterMode === 'local_ollama' ? await buildFallbackSummary(reason) : null;
          data = attachAiMeta(
            {
              status: 'fallback_deterministic',
              reason,
              message: FALLBACK,
              ...(fallbackSummary ? { fallbackSummary } : {}),
            },
            {
              mode: 'fallback_deterministic',
              provider: fallbackSummary ? 'mock_deterministic' : telemetry.providerName,
              model: fallbackSummary ? sanitizeTelemetryIdentifier(fallbackAdapter?.modelName, 'market-summary-v1', 100) : telemetry.modelName,
              fallbackReason: reason,
            },
          );
        } else {
          data = attachAiMeta(
            { status: 'available', mode: adapterMode, ...candidate.data },
            { mode: adapterMode, provider: telemetry.providerName, model: telemetry.modelName },
          );
        }
      } catch (err) {
        const safeReason = buildSafeFailureReason(adapter, err);
        outcome = mapAdapterCodeToLogStatus(safeReason);
        const fallbackSummary = adapterMode === 'local_ollama' ? await buildFallbackSummary(safeReason) : null;
        data = attachAiMeta(
          {
            status: 'fallback_deterministic',
            reason: safeReason,
            message: FALLBACK,
            ...(fallbackSummary ? { fallbackSummary } : {}),
          },
          {
            mode: adapterMode === 'disabled' ? 'disabled' : 'fallback_deterministic',
            provider: fallbackSummary ? 'mock_deterministic' : telemetry.providerName,
            model: fallbackSummary ? sanitizeTelemetryIdentifier(fallbackAdapter?.modelName, 'market-summary-v1', 100) : telemetry.modelName,
            fallbackReason: safeReason,
          },
        );
      }

      try {
        await invocationLogger.record(
          {
            requestId: parsed.data.requestId,
            actorUserId: actorUserId == null ? null : String(actorUserId),
            status: outcome,
            latencyMs: Math.max(0, now() - start),
            providerMode: adapterMode,
          },
          telemetry,
        );
      } catch {
        return attachAiMeta(
          { status: 'fallback_deterministic', reason: 'INVOCATION_LOG_UNAVAILABLE', message: FALLBACK },
          { mode: 'fallback_deterministic', provider: telemetry.providerName, model: telemetry.modelName, fallbackReason: 'INVOCATION_LOG_UNAVAILABLE' },
        );
      }
      return data;
    },
  });
}
