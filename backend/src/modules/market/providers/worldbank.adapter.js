import { buildSourceProvenance, fetchJsonWithRetry, parseSourceTimestamp } from './provider-contract.js';

export const WORLDBANK_SOURCE = buildSourceProvenance({
  sourceKey: 'worldbank-vnm-labor-stats',
  sourceName: 'World Bank Open Data — Vietnam Labor Indicators',
  publisherOwner: 'The World Bank Group (Open Data)',
  referenceUrl: 'https://api.worldbank.org/v2/country/VNM/indicator/SL.UEM.TOTL.ZS?format=json',
  evidenceReferenceUrl: 'https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api-documentation',
  // Macro labor statistics have no job work-mode attribute; do not map to job geography enums.
  geographyScope: null,
  legalBasis: 'CC-BY-4.0 (World Bank Open Data Terms of Use; no API key required; attribution required).',
  tosAndDataRightsNotes: 'Official modeled ILO labor estimate via World Bank API v2 (reference snapshot only in V1). Never conflate annual macro statistic release dates with collection timestamps or job work-mode tags.',
  refreshCadence: 'quarterly',
  attributionText: 'Nguồn thống kê lao động: World Bank Open Data (CC-BY-4.0), chỉ báo SL.UEM.TOTL.ZS.',
});

export function normalizeWorldBankIndicators(payload, { collectedAt = new Date().toISOString() } = {}) {
  const meta = Array.isArray(payload) ? payload[0] : null;
  const rows = Array.isArray(payload) && Array.isArray(payload[1]) ? payload[1] : [];
  const lastUpdated = parseSourceTimestamp(meta?.lastupdated);
  const indicators = [];
  for (const row of rows) {
    if (!row || row.value === null || row.value === undefined) continue;
    const numericValue = Number(row.value);
    if (!Number.isFinite(numericValue)) continue;
    indicators.push({
      sourceKey: WORLDBANK_SOURCE.sourceKey,
      indicatorId: row.indicator?.id ? String(row.indicator.id) : null,
      indicatorName: row.indicator?.value ? String(row.indicator.value) : null,
      countryCode: row.country?.id ? String(row.country.id) : null,
      countryName: row.country?.value ? String(row.country.value) : null,
      year: row.date ? String(row.date) : null,
      value: Number(numericValue.toFixed(4)),
      sourceUpdatedAt: lastUpdated,
      collectedAt,
    });
  }
  return { lastUpdated, indicators };
}

export function createWorldBankAdapter(options = {}) {
  return Object.freeze({
    id: 'worldbank',
    category: 'labor_statistics',
    source: WORLDBANK_SOURCE,
    async fetch({ indicator = 'SL.UEM.TOTL.ZS', country = 'VNM', perPage = 5, timeoutMs = 15_000, maxRetries = 2 } = {}) {
      const safePerPage = Math.max(1, Math.min(20, Number(perPage) || 5));
      const url = `https://api.worldbank.org/v2/country/${encodeURIComponent(country)}/indicator/${encodeURIComponent(indicator)}?format=json&per_page=${safePerPage}`;
      const collectedAt = (options.now ? options.now() : new Date()).toISOString();
      const response = await fetchJsonWithRetry(url, {
        fetchImpl: options.fetchImpl,
        timeoutMs,
        maxRetries,
      });
      const { lastUpdated, indicators } = normalizeWorldBankIndicators(response.payload, { collectedAt });
      return {
        provider: 'worldbank',
        category: 'labor_statistics',
        source: WORLDBANK_SOURCE,
        collectedAt,
        sourceLastUpdate: lastUpdated,
        httpStatus: response.httpStatus,
        durationMs: response.durationMs,
        attempts: response.attempts,
        rawCount: indicators.length,
        records: indicators,
      };
    },
  });
}
