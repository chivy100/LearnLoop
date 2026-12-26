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

export const ARBEITNOW_SOURCE = buildSourceProvenance({
  sourceKey: 'arbeitnow-job-board',
  sourceName: 'Arbeitnow Public Job Board API',
  publisherOwner: 'Arbeitnow',
  referenceUrl: 'https://www.arbeitnow.com/api/job-board-api',
  evidenceReferenceUrl: 'https://www.arbeitnow.com/blog/job-board-api',
  geographyScope: 'international_labeled',
  legalBasis: 'Public no-auth JSON API provided on an as-is basis with attribution link back to arbeitnow.com.',
  tosAndDataRightsNotes: 'Must link back to arbeitnow.com; publisher may revoke API permission at any time. Filtered deterministically to IT/Software roles.',
  refreshCadence: 'daily',
  attributionText: 'Nguồn: Arbeitnow (arbeitnow.com) — dữ liệu quốc tế gắn nhãn riêng.',
});

const tagsOf = (job) => (Array.isArray(job?.tags) ? job.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : []);
// Arbeitnow has no category field; its tags carry the department.
const roleOf = (job) => classifyItRole(job.title, tagsOf(job));

export function normalizeArbeitnowJobs(payload, { collectedAt = new Date().toISOString(), limit = 25 } = {}) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const normalized = [];
  for (const job of rows) {
    if (normalized.length >= limit) break;
    if (!job || !job.slug || !job.title) continue;
    const tags = tagsOf(job);
    const roleInfo = roleOf(job);
    if (!roleInfo.isItRole) continue;
    const locationLabel = cleanText(job.location || (job.remote ? 'Remote' : 'Europe'), 120);
    const publishedAt = parseSourceTimestamp(job.created_at);
    const geographyScope = job.remote && isVnEligibleLocation(locationLabel)
      ? 'vn_eligible_remote'
      : 'international_labeled';
    const sourceUrl = typeof job.url === 'string' && job.url.startsWith('https://') ? job.url.slice(0, 500) : null;

    normalized.push({
      sourceKey: ARBEITNOW_SOURCE.sourceKey,
      externalRecordId: String(job.slug).slice(0, 191),
      title: cleanText(job.title, 255),
      companyName: cleanText(job.company_name, 200),
      roleCode: roleInfo.roleCode,
      roleName: roleInfo.roleName,
      domainTrack: roleInfo.domainTrack,
      careerLevel: inferCareerLevel(job.title),
      geographyScope,
      locationLabel,
      salaryMin: null,
      salaryMax: null,
      currencyCode: null,
      rawSalaryLabel: null,
      // Arbeitnow tags are department names, not skills.
      skillsRaw: [],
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

export function createArbeitnowAdapter(options = {}) {
  return Object.freeze({
    id: 'arbeitnow',
    category: 'job_postings',
    source: ARBEITNOW_SOURCE,
    async fetch({ limit = 25, timeoutMs = 12_000, maxRetries = 2 } = {}) {
      const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25));
      const collectedAt = (options.now ? options.now() : new Date()).toISOString();
      const response = await fetchJsonWithRetry('https://www.arbeitnow.com/api/job-board-api', {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries,
      });
      const records = normalizeArbeitnowJobs(response.payload, { collectedAt, limit: safeLimit });
      return {
        provider: 'arbeitnow',
        category: 'job_postings',
        source: ARBEITNOW_SOURCE,
        collectedAt,
        httpStatus: response.httpStatus,
        durationMs: response.durationMs,
        attempts: response.attempts,
        rawCount: Array.isArray(response.payload?.data) ? response.payload.data.length : 0,
        records,
        snapshotComplete: false,
        snapshotCompletenessReason: 'PARTIAL_FIRST_PAGE_ONLY',
        rejectedExternalIds: (response.payload?.data ?? []).filter((job) => job?.slug && job.title && !roleOf(job).isItRole).map((job) => String(job.slug).slice(0, 191)),
      };
    },
  });
}
