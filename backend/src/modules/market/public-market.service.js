import { parseListQuery } from '../../shared/list-query.js';
import { mapZodError } from '../../shared/errors/app-error.js';
import { jobIdSchema, jobsSearchSchema, publicReportsQuerySchema, reportIdSchema } from './public-market.schemas.js';
import { AppError } from '../../shared/errors/app-error.js';

function parse(schema, input) { const result = schema.safeParse(input); if (!result.success) throw mapZodError(result.error); return result.data; }
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const value = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== cursor || !value || !['collectedAt', 'title'].includes(value.sortBy) || !['asc', 'desc'].includes(value.sortOrder) || typeof value.value !== 'string' || value.sortBy === 'collectedAt' && !Number.isFinite(Date.parse(value.value)) || typeof value.id !== 'string' || !/^[1-9][0-9]{0,19}$/u.test(value.id)) throw new Error('Invalid cursor');
    return value;
  } catch {
    throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Market search cursor is invalid' });
  }
}
const REPORT_LIST = Object.freeze({ search: ['role_name', 'geography_scope', 'provenance_summary'], sorts: { generatedAt: 'generated_at', role: 'role_name', sampleSize: 'sample_size' }, defaultSort: 'generatedAt', defaultOrder: 'desc', tiebreak: 'public_id', ownsPaging: false });

export function createPublicMarketService({ repository, aiUc02Gateway = null } = {}) {
  if (!repository || typeof repository.search !== 'function' || typeof repository.getJob !== 'function' || typeof repository.reports !== 'function' || typeof repository.getReport !== 'function') throw new Error('Public market service requires repository');
  return Object.freeze({
    search(query = {}) { const input = parse(jobsSearchSchema, query); const cursor = decodeCursor(input.cursor); if (cursor && (cursor.sortBy !== input.sortBy || cursor.sortOrder !== input.sortOrder)) throw new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message: 'Market search cursor does not match the selected sort' }); return repository.search({ ...input, cursor }); },
    async getJob(id) { const jobId = parse(jobIdSchema, id); const result = await repository.getJob(jobId); if (!result) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Market job was not found' }); return result; },
    async reports(query = {}) {
      const { q, sortBy, sortOrder, offset, datasetType, ...rest } = query;
      const list = parseListQuery({ q, sortBy, sortOrder, offset, ...(q || sortBy || sortOrder ? { limit: rest.limit } : {}) }, REPORT_LIST);
      const filters = parse(publicReportsQuerySchema, { ...(list ? {} : rest), datasetType });
      return repository.reports(filters.limit, list, filters.datasetType);
    },
    async interpretReport(id, { requestId = undefined, actorUserId = null, signal } = {}) {
      const reportId = parse(reportIdSchema, id);
      const report = await repository.getReport(reportId);
      if (!report) throw new AppError({ statusCode: 404, code: 'RESOURCE_NOT_FOUND', message: 'Market report was not found' });
        const metrics = Array.isArray(report.metrics?.topMetrics) ? report.metrics.topMetrics.slice(0, 25).map((metric) => {
          const count = Number(metric.count ?? metric.value ?? 0);
          return { label: String(metric.label ?? metric.name ?? 'Metric'), count, ratioPct: String(metric.ratioPct ?? (report.sampleSize ? ((count / report.sampleSize) * 100).toFixed(1) : '0.0')) };
        }) : [];
        const interpretation = aiUc02Gateway
          ? await aiUc02Gateway.interpret({ requestId, actorUserId, signal, snapshot: {
            reportPeriod: `${report.period.start}–${report.period.end}`, geography: report.geography, itDomain: 'IT_V1',
            sampleSize: Number(report.sampleSize), realCount: Number(report.provenance.realCount), syntheticCount: Number(report.provenance.syntheticCount),
            unknownFreshnessCount: Number(report.provenance.unknownFreshnessCount), topMetrics: metrics,
          } })
          : { status: 'unavailable', reason: 'GATEWAY_NOT_CONFIGURED' };
      return { ...report, interpretation };
    },
  });
}
