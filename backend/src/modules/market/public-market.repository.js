import { runListQuery, withPagination } from '../../shared/list-query.js';
import { AppError } from '../../shared/errors/app-error.js';

const requireTx = (tx) => { if (!tx || typeof tx.execute !== 'function') throw new TypeError('Public market repository requires active transaction'); };
function escapeLike(value) { return value.replace(/[!%_\\]/gu, (character) => `!${character}`); }
function jobDto(row) {
  return Object.freeze({
    id: String(row.id), title: row.title, companyName: row.company_name,
    canonicalRole: row.role_name ? { id: String(row.canonical_role_id), name: row.role_name, code: row.role_code } : null,
    careerLevel: row.career_level, geography: row.geography_scope, locationLabel: row.location_label,
    salaryMin: row.salary_min, salaryMax: row.salary_max, currencyCode: row.currency_code,
    descriptionSummary: row.description_summary, sourceName: row.source_name, sourceKind: row.source_kind,
    importedFromFile: row.import_batch_id != null,
    // The publishers require a link back to the original posting.
    sourceUrl: row.source_kind === 'real' && /^https:\/\//u.test(row.source_url ?? '') ? row.source_url : null,
    collectedAt: row.collected_at, sourcePublishedAt: row.source_published_at,
    sourceUpdatedAt: row.source_updated_at, freshnessStatus: row.freshness_status,
  });
}
function parseJson(value, fallback) { if (value == null) return fallback; if (typeof value === 'object') return value; try { return JSON.parse(value); } catch { throw new AppError({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'A market report snapshot is invalid' }); } }

export function createPublicMarketRepository({ dbGateway } = {}) {
  if (typeof dbGateway?.withTransaction !== 'function') throw new Error('Public market requires transaction-capable DbGateway');
  return Object.freeze({
    async search(input) {
      return dbGateway.withTransaction(async (tx) => {
        requireTx(tx);
        const where = ["j.is_active = 1", "s.status = 'verified_active'"];
        const params = [];
        const sortColumn = input.sortBy === 'title' ? 'j.title' : 'j.collected_at';
        const direction = input.sortOrder === 'asc' ? 'ASC' : 'DESC';
        const comparator = input.sortOrder === 'asc' ? '>' : '<';
        if (input.cursor) { where.push(`(${sortColumn} ${comparator} ? OR (${sortColumn} = ? AND j.id ${comparator} ?))`); params.push(input.cursor.value, input.cursor.value, input.cursor.id); }
        if (input.itDomain === 'SE') { where.push("r.domain_track = 'software_engineering'"); }
        if (input.itDomain === 'AI_DATA') { where.push("r.domain_track = 'ai_data'"); }
        if (input.itDomain === 'CLOUD') { where.push("r.domain_track = 'cloud_infrastructure'"); }
        if (input.itDomain === 'CYBER_QA') { where.push("r.domain_track IN ('cybersecurity_conditional', 'qa_conditional')"); }
        if (input.roleId) { where.push('j.canonical_role_id = ?'); params.push(input.roleId); }
        if (input.skillId) { where.push('EXISTS (SELECT 1 FROM job_posting_skills AS js WHERE js.job_posting_id = j.id AND js.canonical_skill_id = ?)'); params.push(input.skillId); }
        if (input.careerLevel) { where.push('j.career_level = ?'); params.push(input.careerLevel); }
        if (input.geography) { where.push('j.geography_scope = ?'); params.push(input.geography); }
        const effectiveDatasetType = input.datasetType ?? 'real';
        if (effectiveDatasetType !== 'all') {
          where.push('s.source_kind = ?');
          params.push(effectiveDatasetType);
        }
        if (input.freshness) { where.push('j.freshness_status = ?'); params.push(input.freshness); }
        if (input.q) {
          const pattern = `%${escapeLike(input.q)}%`;
          where.push("(j.title LIKE ? ESCAPE '!' OR COALESCE(j.company_name, '') LIKE ? ESCAPE '!' OR COALESCE(j.description_summary, '') LIKE ? ESCAPE '!')");
          params.push(pattern, pattern, pattern);
        }
        const [rows] = await tx.execute(
          `SELECT j.id, j.title, j.company_name, j.canonical_role_id, r.name AS role_name, r.code AS role_code,
                  j.career_level, j.geography_scope, j.location_label, j.salary_min, j.salary_max, j.currency_code,
                  j.description_summary, s.name AS source_name, s.source_kind, j.source_url, j.import_batch_id, j.collected_at,
                  DATE_FORMAT(j.collected_at, '%Y-%m-%d %H:%i:%s.%f') AS cursor_collected_at,
                  j.source_published_at, j.source_updated_at, j.freshness_status
           FROM job_postings AS j
           JOIN data_sources AS s ON s.id = j.data_source_id
           LEFT JOIN canonical_roles AS r ON r.id = j.canonical_role_id
           WHERE ${where.join(' AND ')}
           ORDER BY ${sortColumn} ${direction}, j.id ${direction} LIMIT ?`,
          [...params, input.limit + 1],
        );
        const hasMore = rows.length > input.limit;
        const page = hasMore ? rows.slice(0, input.limit) : rows;
        const last = page.at(-1);
        const value = input.sortBy === 'title' ? last?.title : last?.cursor_collected_at ?? (last?.collected_at instanceof Date ? last.collected_at.toISOString().replace('T', ' ').replace('Z', '') : last?.collected_at ? String(last.collected_at).replace('T', ' ').replace('Z', '') : null);
        const nextCursor = hasMore && value !== undefined && value !== null ? Buffer.from(JSON.stringify({ sortBy: input.sortBy, sortOrder: input.sortOrder, value: String(value), id: String(last.id) }), 'utf8').toString('base64url') : null;
        return { items: page.map(jobDto), nextCursor };
      });
    },
    async getJob(jobId) {
      return dbGateway.withTransaction(async (tx) => {
        requireTx(tx);
        const [rows] = await tx.execute(
          `SELECT j.id, j.title, j.company_name, j.canonical_role_id, r.name AS role_name, r.code AS role_code,
                  j.career_level, j.geography_scope, j.location_label, j.salary_min, j.salary_max, j.currency_code,
                  j.description_summary, s.name AS source_name, s.source_kind, j.source_url, j.import_batch_id, j.collected_at,
                  j.source_published_at, j.source_updated_at, j.freshness_status
           FROM job_postings AS j JOIN data_sources AS s ON s.id = j.data_source_id
           LEFT JOIN canonical_roles AS r ON r.id = j.canonical_role_id
           WHERE j.id = ? AND j.is_active = 1 AND s.status = 'verified_active' LIMIT 1`, [jobId],
        );
        return rows[0] ? jobDto(rows[0]) : null;
      });
    },
    async reports(limit, list = null, datasetType = 'real') {
      return dbGateway.withTransaction(async (tx) => {
        requireTx(tx);
        const effectiveDatasetType = datasetType ?? 'real';
        let datasetWhere = '';
        let filterParams = [];
        if (effectiveDatasetType === 'real') {
          // Real-only reports must include a real source and exclude any synthetic contamination.
          datasetWhere = "WHERE EXISTS (SELECT 1 FROM market_report_sources m JOIN data_sources d ON d.id = m.data_source_id WHERE m.market_report_id = mr.id AND d.source_kind = 'real') AND NOT EXISTS (SELECT 1 FROM market_report_sources m JOIN data_sources d ON d.id = m.data_source_id WHERE m.market_report_id = mr.id AND d.source_kind = 'synthetic')";
        } else if (effectiveDatasetType === 'synthetic') {
          datasetWhere = "WHERE EXISTS (SELECT 1 FROM market_report_sources m JOIN data_sources d ON d.id = m.data_source_id WHERE m.market_report_id = mr.id AND d.source_kind = 'synthetic') AND NOT EXISTS (SELECT 1 FROM market_report_sources m JOIN data_sources d ON d.id = m.data_source_id WHERE m.market_report_id = mr.id AND d.source_kind = 'real')";
        }
        const select = `SELECT mr.public_id, mr.canonical_role_id, r.name AS role_name, mr.geography_scope,
                  mr.period_start_date, mr.period_end_date, mr.sample_size, mr.freshness_unknown_count,
                  mr.provenance_summary, mr.metrics_snapshot_json, mr.generated_at,
                  COALESCE(SUM(CASE WHEN ds.source_kind = 'real' THEN mrs.record_count_contributed ELSE 0 END), 0) AS real_count,
                  COALESCE(SUM(CASE WHEN ds.source_kind = 'synthetic' THEN mrs.record_count_contributed ELSE 0 END), 0) AS synthetic_count,
                  GROUP_CONCAT(DISTINCT ds.name ORDER BY ds.name SEPARATOR ', ') AS source_names
           FROM market_reports mr
           LEFT JOIN canonical_roles r ON r.id = mr.canonical_role_id
           LEFT JOIN market_report_sources mrs ON mrs.market_report_id = mr.id
           LEFT JOIN data_sources ds ON ds.id = mrs.data_source_id
           ${datasetWhere}
           GROUP BY mr.id`;
        const found = list ? await runListQuery(tx, select, filterParams, list) : null;
        const rows = found ? found.rows : (await tx.execute(`${select} ORDER BY mr.generated_at DESC, mr.id DESC LIMIT ?`, [...filterParams, limit]))[0];
        return withPagination(rows.map((row) => ({
          publicId: row.public_id, role: row.role_name, geography: row.geography_scope,
          period: { start: row.period_start_date, end: row.period_end_date }, sampleSize: Number(row.sample_size),
          freshnessUnknownCount: Number(row.freshness_unknown_count), provenanceSummary: row.provenance_summary,
          metrics: parseJson(row.metrics_snapshot_json, {}), generatedAt: row.generated_at,
          provenance: {
            sourceNames: row.source_names ? row.source_names.split(', ') : [], realCount: Number(row.real_count), syntheticCount: Number(row.synthetic_count), unknownFreshnessCount: Number(row.freshness_unknown_count),
            observationWindow: { start: row.period_start_date, end: row.period_end_date },
            collectedRange: parseJson(row.metrics_snapshot_json, {}).collectedRange ?? null,
            geography: row.geography_scope, activeFilters: parseJson(row.metrics_snapshot_json, {}).activeFilters ?? {},
          },
        })), found?.pagination);
      });
    },
    async getReport(publicId) {
      return dbGateway.withTransaction(async (tx) => {
        requireTx(tx);
        const [rows] = await tx.execute(
          `SELECT mr.public_id, mr.canonical_role_id, r.name AS role_name, mr.geography_scope,
                  mr.period_start_date, mr.period_end_date, mr.sample_size, mr.freshness_unknown_count,
                  mr.provenance_summary, mr.metrics_snapshot_json, mr.generated_at,
                  COALESCE(SUM(CASE WHEN ds.source_kind = 'real' THEN mrs.record_count_contributed ELSE 0 END), 0) AS real_count,
                  COALESCE(SUM(CASE WHEN ds.source_kind = 'synthetic' THEN mrs.record_count_contributed ELSE 0 END), 0) AS synthetic_count,
                  GROUP_CONCAT(DISTINCT ds.name ORDER BY ds.name SEPARATOR ', ') AS source_names
           FROM market_reports mr
           LEFT JOIN canonical_roles r ON r.id = mr.canonical_role_id
           LEFT JOIN market_report_sources mrs ON mrs.market_report_id = mr.id
           LEFT JOIN data_sources ds ON ds.id = mrs.data_source_id
           WHERE mr.public_id = ?
             AND EXISTS (SELECT 1 FROM market_report_sources m JOIN data_sources d ON d.id = m.data_source_id WHERE m.market_report_id = mr.id AND d.status = 'verified_active')
           GROUP BY mr.id LIMIT 1`, [publicId],
        );
        const row = rows[0];
        return row ? {
          publicId: row.public_id, role: row.role_name, geography: row.geography_scope,
          period: { start: row.period_start_date, end: row.period_end_date }, sampleSize: Number(row.sample_size),
          freshnessUnknownCount: Number(row.freshness_unknown_count), provenanceSummary: row.provenance_summary,
          metrics: parseJson(row.metrics_snapshot_json, {}), generatedAt: row.generated_at,
          provenance: {
            sourceNames: row.source_names ? row.source_names.split(', ') : [], realCount: Number(row.real_count), syntheticCount: Number(row.synthetic_count), unknownFreshnessCount: Number(row.freshness_unknown_count),
            observationWindow: { start: row.period_start_date, end: row.period_end_date },
            collectedRange: parseJson(row.metrics_snapshot_json, {}).collectedRange ?? null,
            geography: row.geography_scope, activeFilters: parseJson(row.metrics_snapshot_json, {}).activeFilters ?? {},
          },
        } : null;
      });
    },
  });
}
