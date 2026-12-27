import {
  FINGERPRINT_VERSION,
  buildSourceProvenance,
  classifyItRole,
  cleanText,
  computeDedupFingerprint,
  fetchJsonWithRetry,
  inferCareerLevel,
  isVnEligibleLocation,
  parseSourceTimestamp,
  stripHtmlToSummary, buildMatchText,
} from './provider-contract.js';

export const REMOTIVE_SOURCE = buildSourceProvenance({
  sourceKey: 'remotive-remote-jobs',
  sourceName: 'Remotive Remote Software Jobs API',
  publisherOwner: 'Remotive',
  referenceUrl: 'https://remotive.com/api/remote-jobs?category=software-dev',
  evidenceReferenceUrl: 'https://github.com/remotive-com/remote-jobs-api',
  geographyScope: 'vn_eligible_remote',
  legalBasis: 'Public Remotive API with mandatory attribution & backlink to original Remotive URL; max 4 syncs/day, <=2 req/min; no syndication to third-party job boards.',
  tosAndDataRightsNotes: 'Must display Remotive as source and link to original listing URL. Delayed ~24h by publisher. Strictly forbidden to syndicate to Jooble/Google Jobs/LinkedIn.',
  refreshCadence: '4x_daily_max',
  attributionText: 'Nguồn: Remotive (remotive.com) — liên kết gốc được bảo toàn theo điều khoản API.',
});

const tagsOf = (job) => (Array.isArray(job?.tags) ? job.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : []);
const roleOf = (job) => classifyItRole(job.title, [job.category], tagsOf(job));

export function normalizeRemotiveJobs(payload, { collectedAt = new Date().toISOString(), limit = 25 } = {}) {
  const rows = Array.isArray(payload?.jobs) ? payload.jobs : [];
  const normalized = [];
  for (const job of rows) {
    if (normalized.length >= limit) break;
    if (!job || job.id === undefined || !job.title) continue;
    const tags = tagsOf(job);
    const roleInfo = roleOf(job);
    if (!roleInfo.isItRole) continue;
    const locationLabel = cleanText(job.candidate_required_location || 'Remote', 120);
    const publishedAt = parseSourceTimestamp(job.publication_date);
    const geographyScope = isVnEligibleLocation(locationLabel) ? 'vn_eligible_remote' : 'international_labeled';
    const sourceUrl = typeof job.url === 'string' && job.url.startsWith('https://') ? job.url.slice(0, 500) : null;

    normalized.push({
      sourceKey: REMOTIVE_SOURCE.sourceKey,
      externalRecordId: String(job.id),
      title: cleanText(job.title, 255),
      companyName: cleanText(job.company_name, 200),
      roleCode: roleInfo.roleCode,
      roleName: roleInfo.roleName,
      domainTrack: roleInfo.domainTrack,
      careerLevel: inferCareerLevel(job.title),
      geographyScope,
      locationLabel,
      // Remotive returns free-text salary; avoid guessing currency/units without verified parser.
      salaryMin: null,
      salaryMax: null,
      currencyCode: null,
      rawSalaryLabel: job.salary ? String(job.salary).trim().slice(0, 120) : null,
      skillsRaw: tags,
      descriptionSummary: stripHtmlToSummary(job.description),
      matchText: buildMatchText(job.title, tags, job.description),
      sourceUrl,
      collectedAt,
      sourcePublishedAt: publishedAt,
      sourceUpdatedAt: null,
      freshnessStatus: publishedAt ? 'known' : 'unknown',
      dedupFingerprint: computeDedupFingerprint({
        companyName: job.company_name,
        title: job.title,
        locationLabel,
      }),
      fingerprintVersion: FINGERPRINT_VERSION,
    });
  }
  return normalized;
}

export function createRemotiveAdapter(options = {}) {
  return Object.freeze({
    id: 'remotive',
    category: 'job_postings',
    source: REMOTIVE_SOURCE,
    // The publisher allows four syncs a day and two requests a minute, so at most one retry.
    dailyFetchLimit: 4,
    async fetch({ limit = 25, timeoutMs = 12_000, maxRetries = 1 } = {}) {
      const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
      const url = `https://remotive.com/api/remote-jobs?category=software-dev&limit=${safeLimit}`;
      const collectedAt = (options.now ? options.now() : new Date()).toISOString();
      const response = await fetchJsonWithRetry(url, {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries: Math.min(1, maxRetries),
      });
      const records = normalizeRemotiveJobs(response.payload, { collectedAt, limit: safeLimit });
      return {
        provider: 'remotive',
        category: 'job_postings',
        source: REMOTIVE_SOURCE,
        collectedAt,
        httpStatus: response.httpStatus,
        durationMs: response.durationMs,
        attempts: response.attempts,
        rawCount: Array.isArray(response.payload?.jobs) ? response.payload.jobs.length : 0,
        records,
        snapshotComplete: false,
        snapshotCompletenessReason: 'LIMIT_CAPPED_DELAYED_FEED_NO_PAGINATION',
        rejectedExternalIds: (response.payload?.jobs ?? []).filter((job) => job?.id !== undefined && job.title && !roleOf(job).isItRole).map((job) => String(job.id)),
      };
    },
  });
}
