import crypto from 'node:crypto';

export const FINGERPRINT_VERSION = 'v1-cross-source';
export const DEFAULT_USER_AGENT = 'LearnLoop-V1/1.0 (+academic-market-intelligence; contact-pending)';
export const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024; // 4 MiB guard for large public JSON feeds

const HTML_TAG_RE = /<[^>]+>/gu;
const MULTI_SPACE_RE = /\s+/gu;

const NAMED_ENTITIES = Object.freeze({
  hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', apos: "'",
});

function decodeCodePoint(code, fallback) {
  const value = code[0].toLowerCase() === 'x' ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
  return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : fallback;
}

// Feeds often encode twice (&amp;nbsp;), so the ampersand is decoded before the rest.
export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&(?:amp;)+/giu, '&')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#(x[0-9a-f]+|[0-9]+);/giu, (entity, code) => decodeCodePoint(code, entity))
    .replace(/&(hellip|ndash|mdash|lsquo|rsquo|ldquo|rdquo|bull|middot|apos);/giu, (_, name) => NAMED_ENTITIES[name.toLowerCase()]);
}

// A short field from a feed (title, company, place), readable and bounded.
export function cleanText(value, maxLength) {
  const text = decodeEntities(value).replace(MULTI_SPACE_RE, ' ').trim().slice(0, maxLength).trim();
  return text || null;
}

export function stripHtmlToSummary(rawHtml, maxLength = 1800) {
  if (typeof rawHtml !== 'string' || rawHtml.trim() === '') return null;
  const decoded = decodeEntities(rawHtml
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(HTML_TAG_RE, ' '))
    .replace(MULTI_SPACE_RE, ' ')
    .trim();
  if (!decoded) return null;
  return decoded.length > maxLength ? `${decoded.slice(0, maxLength - 3).trim()}...` : decoded;
}

/**
 * Parse a provider timestamp strictly without substituting collectedAt.
 * Returns ISO-8601 UTC string or null if absent/invalid.
 */
export function parseSourceTimestamp(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const ms = rawValue < 1e12 ? rawValue * 1000 : rawValue;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    // Remotive sometimes emits ISO-like timestamps without trailing timezone Z.
    const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/u.test(trimmed)
      ? `${trimmed}Z`
      : trimmed;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/** Full posting text used only to find approved skills; it is not stored. */
export function buildMatchText(title, tags, rawHtml) {
  return [title, ...(tags ?? []), stripHtmlToSummary(rawHtml, 20_000)].filter(Boolean).join('\n');
}

export function normalizeTextKey(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Cross-source deduplication fingerprint (never drops source attribution; stored per row).
 */
export function computeDedupFingerprint({ companyName, title, locationLabel }) {
  const canonical = [
    normalizeTextKey(companyName || ''),
    normalizeTextKey(title || ''),
    normalizeTextKey(locationLabel || ''),
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function inferCareerLevel(title, explicitLevel = null) {
  const text = `${explicitLevel || ''} ${title || ''}`.toLowerCase();
  if (/\b(intern|internship|trainee)\b/u.test(text)) return 'intern';
  if (/\b(fresher|graduate|entry[- ]level|new grad)\b/u.test(text)) return 'fresher';
  if (/\b(junior|jr\.?)\b/u.test(text)) return 'junior';
  if (/\b(lead|staff|principal|architect|head|director|vp|manager)\b/u.test(text)) return 'lead_other';
  if (/\b(senior|sr\.?)\b/u.test(text)) return 'senior';
  if (/\b(mid|mid[- ]level|intermediate)\b/u.test(text)) return 'mid';
  return 'unspecified';
}

const TRACK_RULES = [
  { track: 'ai_data', roleCode: 'data-engineering', roleName: 'Data Engineer', pattern: /\bdata (platform |infrastructure |warehouse )?engineer/u },
  { track: 'ai_data', roleCode: 'data-engineer', roleName: 'Data / AI Engineer', pattern: /\b(data|machine learning|ml|ai|analytics|bi|etl|llm|nlp|scientist)\b/u },
  { track: 'cloud_infrastructure', roleCode: 'devops-cloud-engineer', roleName: 'DevOps / Cloud Engineer', pattern: /\b(devops|sre|cloud|kubernetes|aws|gcp|azure|infrastructure|platform engineer|sysadmin|terraform)\b/u },
  { track: 'qa_conditional', roleCode: 'qa-engineer', roleName: 'QA / Test Engineer', pattern: /\b(qa|quality assurance|sdet|test engineer|automation test|tester)\b/u },
  { track: 'cybersecurity_conditional', roleCode: 'security-engineer', roleName: 'Security Engineer', pattern: /\b(security|cyber|infosec|forensik|soc|pentest|appsec|devsecops)\b/u },
  { track: 'software_engineering', roleCode: 'software-engineer', roleName: 'Software Engineer', pattern: /\b(software|developer|engineer|backend|frontend|full[- ]?stack|react|node|java|python|golang|go\b|php|ruby|rust|c\+\+|\.net|android|ios|mobile|web)\b/u },
];

// Product scope: software, data/AI, cloud/operations, testing and security work.
// 1. A title naming a business function is never an IT job.
// 2. When the source files the posting under an IT category, a role keyword in the title is enough.
// 3. Otherwise (other category, department name or none) the title itself must name IT work.
const NON_IT_TITLE = /\b(sales|copywriter|marketing|recruiter|recruiting|account executive|accountant|accounting|office assistant|business development|payments operations|health and safety|safety officer)\b/u;
const IT_CATEGORY = /^(information technology|it|it security|it - engineering.*|software( development| engineering| engineers| department)?|cyber ?security|data science( & analytics)?|data( and analytics)?|analytics|devops( & infrastructure| \/ sysadmin)?|infrastructure & devops|ai platform|qa( & testing)?|technical support|system and network administration|programming|artificial intelligence|product & engineering)$/u;
const EXPLICIT_IT_TITLE = /\b(software|developer|programmer|devops|devsecops|sre|site reliability|back[- ]?end|front[- ]?end|full[- ]?stack|data (engineer|scientist|analyst|architect)|data (&|and) analytics|machine learning|ml engineer|ai engineer|cyber|infosec|appsec|penetration|pentest|security (engineer|analyst|architect)|sysadmin|system administrator|network (engineer|administrator)|cloud (engineer|architect)|platform engineer|database|qa (engineer|analyst)|test automation|sdet|service desk|it support|kubernetes|android|ios developer|data engineering|mlops|application security|devx)\b|entwickler|programmierer|informatik|forensik/u;
const GENERIC_IT_TITLE = /\bit\b|forensik|programm|entwickler|informatik|service desk/u;
const trackRuleFor = (text) => TRACK_RULES.find((rule) => rule.pattern.test(text));
const lower = (values) => (Array.isArray(values) ? values : []).map((value) => decodeEntities(value).trim().toLowerCase()).filter(Boolean);

export function classifyItRole(title, categories = [], tags = []) {
  const titleText = decodeEntities(title).toLowerCase();
  const sourceCategories = lower(categories);
  const filedUnderIt = sourceCategories.some((category) => IT_CATEGORY.test(category));
  const namesItWork = EXPLICIT_IT_TITLE.test(titleText) || GENERIC_IT_TITLE.test(titleText);
  let rule = null;
  if (!NON_IT_TITLE.test(titleText) && (filedUnderIt || namesItWork)) {
    rule = trackRuleFor(titleText);
    if (!rule && namesItWork) {
      rule = trackRuleFor([...sourceCategories, ...lower(tags)].join(' ')) ?? TRACK_RULES.at(-1);
    }
    // Under an IT category, engineering leads and architects carry no keyword the rules know.
    if (!rule && filedUnderIt && /\b(engineering|architect)\b/u.test(titleText)) rule = TRACK_RULES.at(-1);
  }
  if (!rule) return { isItRole: false, domainTrack: null, roleCode: null, roleName: null };
  return { isItRole: true, domainTrack: rule.track, roleCode: rule.roleCode, roleName: rule.roleName };
}

export function normalizeSalary({ min = null, max = null, currency = null } = {}) {
  const parsedMin = min === null || min === undefined || min === '' ? null : Number(min);
  const parsedMax = max === null || max === undefined || max === '' ? null : Number(max);
  const hasMin = parsedMin !== null && Number.isFinite(parsedMin) && parsedMin > 0;
  const hasMax = parsedMax !== null && Number.isFinite(parsedMax) && parsedMax > 0;
  const cleanCurrency = typeof currency === 'string' && /^[A-Za-z]{3}$/u.test(currency.trim())
    ? currency.trim().toUpperCase()
    : null;

  if (!hasMin && !hasMax) {
    return { salaryMin: null, salaryMax: null, currencyCode: null };
  }
  let salaryMin = hasMin ? Number(parsedMin.toFixed(2)) : null;
  let salaryMax = hasMax ? Number(parsedMax.toFixed(2)) : null;
  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) {
    [salaryMin, salaryMax] = [salaryMax, salaryMin];
  }
  return { salaryMin, salaryMax, currencyCode: cleanCurrency };
}

// "Remote" says how the work is done, not where applicants may live, so on its own it counts only
// when the label names no place at all. "Remote - US" is not open to Vietnam.
export function isVnEligibleLocation(locationLabel) {
  if (typeof locationLabel !== 'string') return false;
  const low = locationLabel.toLowerCase().trim();
  if (/^(?:(?:fully|100%)\s+)?remote$/u.test(low)) return true;
  const withoutOtherParts = low.replace(/\b(?:western|central|south|east) asia\b/gu, '');
  return /\b(worldwide|anywhere|global|apac|asia|vietnam|viet nam|vn|hanoi|ho chi minh|saigon|da nang)\b/u.test(withoutOtherParts);
}

/**
 * Bounded, timeout-enforced, retry-safe JSON fetcher using native Node 24 fetch().
 * Never retries 4xx (except 429 respecting Retry-After), never reads unbounded payloads.
 */
export async function fetchJsonWithRetry(url, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 12_000,
  maxRetries = 2,
  maxBytes = DEFAULT_MAX_RESPONSE_BYTES,
  userAgent = DEFAULT_USER_AGENT,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is required');
  }
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`Provider URL must use HTTPS: ${parsedUrl.origin}`);
  }

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const startedAt = now();
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'User-Agent': userAgent,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status === 429 || response.status >= 500) {
        const retryAfterHeader = response.headers?.get?.('retry-after');
        const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const backoffMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
          ? Math.min(retryAfterSeconds * 1000, 10_000)
          : Math.min(500 * (2 ** attempt), 4_000);
        lastError = new Error(`Provider returned HTTP ${response.status}`);
        lastError.code = response.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'PROVIDER_HTTP_5XX';
        lastError.httpStatus = response.status;
        if (attempt < maxRetries) {
          await sleep(backoffMs);
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        const err = new Error(`Provider returned HTTP ${response.status}`);
        err.code = 'PROVIDER_HTTP_ERROR';
        err.httpStatus = response.status;
        throw err;
      }

      const contentLength = Number(response.headers?.get?.('content-length') || 0);
      if (contentLength > maxBytes) {
        const err = new Error(`Provider response exceeded ${maxBytes} bytes`);
        err.code = 'PROVIDER_RESPONSE_TOO_LARGE';
        throw err;
      }

      let rawText;
      let receivedBytes = 0;
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            receivedBytes += value.byteLength;
            if (receivedBytes > maxBytes) {
              await reader.cancel().catch(() => {});
              const err = new Error(`Provider response exceeded ${maxBytes} bytes`);
              err.code = 'PROVIDER_RESPONSE_TOO_LARGE';
              throw err;
            }
            chunks.push(Buffer.from(value));
          }
        } finally {
          reader.releaseLock?.();
        }
        rawText = Buffer.concat(chunks, receivedBytes).toString('utf8');
      } else {
        rawText = await response.text();
        receivedBytes = Buffer.byteLength(rawText, 'utf8');
        if (receivedBytes > maxBytes) {
          const err = new Error(`Provider response exceeded ${maxBytes} bytes`);
          err.code = 'PROVIDER_RESPONSE_TOO_LARGE';
          throw err;
        }
      }

      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        const err = new Error('Provider returned invalid JSON');
        err.code = 'PROVIDER_INVALID_JSON';
        throw err;
      }

      return {
        payload,
        httpStatus: response.status,
        bytes: receivedBytes,
        durationMs: Math.max(0, now() - startedAt),
        attempts: attempt + 1,
      };
    } catch (err) {
      lastError = err;
      const isRetryable = err?.name === 'TimeoutError'
        || err?.name === 'AbortError'
        || err?.code === 'PROVIDER_RATE_LIMITED'
        || err?.code === 'PROVIDER_HTTP_5XX'
        || err?.name === 'TypeError'; // network error from undici fetch
      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }
      await sleep(Math.min(500 * (2 ** attempt), 4_000));
    }
  }
  throw lastError || new Error('Provider fetch failed');
}

export function buildSourceProvenance({
  sourceKey,
  sourceName,
  publisherOwner,
  referenceUrl,
  evidenceReferenceUrl,
  geographyScope,
  legalBasis,
  tosAndDataRightsNotes,
  refreshCadence,
  attributionText,
}) {
  return Object.freeze({
    sourceKey,
    name: sourceName,
    sourceKind: 'real',
    publisherOwner,
    referenceUrl,
    evidenceReferenceUrl,
    geographyScope,
    legalBasis,
    tosAndDataRightsNotes,
    refreshCadence,
    attributionText,
  });
}
