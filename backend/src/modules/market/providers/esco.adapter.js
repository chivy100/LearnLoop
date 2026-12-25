import { buildSourceProvenance, classifyItRole, fetchJsonWithRetry } from './provider-contract.js';

export const ESCO_SOURCE = buildSourceProvenance({
  sourceKey: 'eu-esco-taxonomy',
  sourceName: 'European Commission ESCO Occupations API',
  publisherOwner: 'European Commission (DG EMPL)',
  referenceUrl: 'https://ec.europa.eu/esco/api/search',
  evidenceReferenceUrl: 'https://ec.europa.eu/esco/portal/api',
  geographyScope: 'international_labeled',
  legalBasis: 'EU Open Data / ESCO reuse policy (official public REST API, no API key required; attribution to European Commission ESCO).',
  tosAndDataRightsNotes: 'Official EU linked-data classification. Used strictly as reference occupation/skill taxonomy; preserve ESCO URI provenance.',
  refreshCadence: 'monthly',
  attributionText: 'Nguồn phân loại nghề nghiệp: European Commission — ESCO.',
});

export function normalizeEscoOccupations(payload, { collectedAt = new Date().toISOString(), limit = 20 } = {}) {
  const results = Array.isArray(payload?._embedded?.results) ? payload._embedded.results : [];
  const normalized = [];
  for (const item of results) {
    if (normalized.length >= limit) break;
    if (!item?.uri || !item?.title) continue;
    const slug = String(item.uri).split('/').pop()?.replace(/[^a-zA-Z0-9_-]/gu, '') || '';
    if (!slug) continue;
    const roleInfo = classifyItRole(item.title, ['Information Technology']);
    normalized.push({
      sourceKey: ESCO_SOURCE.sourceKey,
      externalUri: String(item.uri),
      code: `esco-${slug.slice(0, 60).toLowerCase()}`,
      name: String(item.title).trim().slice(0, 150),
      className: item.className || 'Occupation',
      domainTrack: roleInfo.domainTrack || 'software_engineering',
      collectedAt,
    });
  }
  return normalized;
}

export function createEscoAdapter(options = {}) {
  return Object.freeze({
    id: 'esco',
    category: 'taxonomy_reference',
    source: ESCO_SOURCE,
    async fetch({ query = 'software developer', limit = 15, timeoutMs = 12_000, maxRetries = 2 } = {}) {
      const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
      const params = new URLSearchParams({
        text: query,
        type: 'occupation',
        language: 'en',
        limit: String(safeLimit),
      });
      const url = `https://ec.europa.eu/esco/api/search?${params.toString()}`;
      const collectedAt = (options.now ? options.now() : new Date()).toISOString();
      const response = await fetchJsonWithRetry(url, {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries,
      });
      const records = normalizeEscoOccupations(response.payload, { collectedAt, limit: safeLimit });
      return {
        provider: 'esco',
        category: 'taxonomy_reference',
        source: ESCO_SOURCE,
        collectedAt,
        httpStatus: response.httpStatus,
        durationMs: response.durationMs,
        attempts: response.attempts,
        rawCount: Number(response.payload?.total ?? records.length),
        records,
      };
    },
  });
}
