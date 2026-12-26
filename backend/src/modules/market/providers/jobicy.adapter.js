import {
  FINGERPRINT_VERSION,
  buildSourceProvenance,
  classifyItRole,
  cleanText,
  computeDedupFingerprint,
  fetchJsonWithRetry,
  inferCareerLevel,
  isVnEligibleLocation,
  normalizeSalary,
  parseSourceTimestamp,
  stripHtmlToSummary, buildMatchText,
} from './provider-contract.js';

export const JOBICY_SOURCE = buildSourceProvenance({
  sourceKey: 'jobicy-remote-jobs',
  sourceName: 'Jobicy Remote Jobs API v2',
  publisherOwner: 'Jobicy',
  referenceUrl: 'https://jobicy.com/api/v2/remote-jobs?tag=dev',
  evidenceReferenceUrl: 'https://jobicy.com/jobs-rss-feed',
  geographyScope: 'vn_eligible_remote',
  legalBasis: 'Public no-auth JSON API; preserves original Jobicy listing URL & attribution; 7-day rolling window.',
  tosAndDataRightsNotes: 'Respect rate limit (30 req/s max, Retry-After). Always preserve original Jobicy URL attribution for free public tier.',
  refreshCadence: 'daily',
  attributionText: 'Nguồn: Jobicy (jobicy.com) — giữ nguyên liên kết tin tuyển dụng gốc.',
});

const industriesOf = (job) => (Array.isArray(job?.jobIndustry) ? job.jobIndustry.map((t) => cleanText(t, 80)).filter(Boolean) : []);
const roleOf = (job) => classifyItRole(job.jobTitle, industriesOf(job));

export function normalizeJobicyJobs(payload, { collectedAt = new Date().toISOString(), limit = 25 } = {}) {
  const rows = Array.isArray(payload?.jobs) ? payload.jobs : [];
  const normalized = [];
  for (const job of rows) {
    if (normalized.length >= limit) break;
    if (!job || job.id === undefined || !job.jobTitle) continue;
    const industryTags = industriesOf(job);
    const roleInfo = roleOf(job);
    if (!roleInfo.isItRole) continue;
    const locationLabel = cleanText(job.jobGeo || 'Remote', 120);
    const publishedAt = parseSourceTimestamp(job.pubDate);
    const salary = normalizeSalary({
      min: job.salaryMin ?? job.annualSalaryMin,
      max: job.salaryMax ?? job.annualSalaryMax,
      currency: job.salaryCurrency,
    });
    const geographyScope = isVnEligibleLocation(locationLabel) ? 'vn_eligible_remote' : 'international_labeled';
    const sourceUrl = typeof job.url === 'string' && job.url.startsWith('https://') ? job.url.slice(0, 500) : null;

    normalized.push({
      sourceKey: JOBICY_SOURCE.sourceKey,
      externalRecordId: String(job.id),
      title: cleanText(job.jobTitle, 255),
      companyName: cleanText(job.companyName, 200),
      roleCode: roleInfo.roleCode,
      roleName: roleInfo.roleName,
      domainTrack: roleInfo.domainTrack,
      careerLevel: inferCareerLevel(job.jobTitle, job.jobLevel),
      geographyScope,
      locationLabel,
      salaryMin: salary.salaryMin,
      salaryMax: salary.salaryMax,
      currencyCode: salary.currencyCode,
      rawSalaryLabel: null,
      // Jobicy provides industry labels (not granular skill tags); keep them separated rather than polluting skills.
      skillsRaw: [],
      industryTags: industryTags.slice(0, 8),
      descriptionSummary: stripHtmlToSummary(job.jobExcerpt || job.jobDescription),
      matchText: buildMatchText(job.jobTitle, [], job.jobDescription || job.jobExcerpt),
      sourceUrl,
      collectedAt,
      sourcePublishedAt: publishedAt,
      sourceUpdatedAt: parseSourceTimestamp(job.updatedAt ?? job.dateModified),
      freshnessStatus: publishedAt ? 'known' : 'unknown',
      dedupFingerprint: computeDedupFingerprint({
        companyName: job.companyName,
        title: job.jobTitle,
        locationLabel,
      }),
      fingerprintVersion: FINGERPRINT_VERSION,
    });
  }
  return normalized;
}

export function createJobicyAdapter(options = {}) {
  return Object.freeze({
    id: 'jobicy',
    category: 'job_postings',
    source: JOBICY_SOURCE,
    async fetch({ limit = 25, timeoutMs = 12_000, maxRetries = 2 } = {}) {
      const safeLimit = Math.max(1, Math.min(50, Number(limit) || 25));
      const fetchCount = Math.min(50, Math.max(safeLimit, safeLimit * 2));
      const url = `https://jobicy.com/api/v2/remote-jobs?count=${fetchCount}&tag=dev`;
      const collectedAt = (options.now ? options.now() : new Date()).toISOString();
      const response = await fetchJsonWithRetry(url, {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries,
      });
      const records = normalizeJobicyJobs(response.payload, { collectedAt, limit: safeLimit });
      return {
        provider: 'jobicy',
        category: 'job_postings',
        source: JOBICY_SOURCE,
        collectedAt,
        sourceLastUpdate: parseSourceTimestamp(response.payload?.lastUpdate),
        apiVersion: response.payload?.apiVersion ?? null,
        httpStatus: response.httpStatus,
        durationMs: response.durationMs,
        attempts: response.attempts,
        rawCount: Array.isArray(response.payload?.jobs) ? response.payload.jobs.length : 0,
        records,
        snapshotComplete: false,
        snapshotCompletenessReason: 'ROLLING_WINDOW_CAPPED_NO_PAGINATION',
        rejectedExternalIds: (response.payload?.jobs ?? []).filter((job) => job?.id !== undefined && job.jobTitle && !roleOf(job).isItRole).map((job) => String(job.id)),
      };
    },
  });
}
