import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/shared/errors/app-error.js';
import { createAiUc02Gateway, createMockDeterministicAiUc02Adapter } from '../../src/modules/ai-governance-gateway/ai-uc02-gateway.js';
import { createPublicMarketRepository } from '../../src/modules/market/public-market.repository.js';
import { createPublicMarketService } from '../../src/modules/market/public-market.service.js';

test('public jobs search escapes SQL LIKE wildcards and binds all user values', async () => {
  let captured;
  const repository = createPublicMarketRepository({ dbGateway: { withTransaction: (fn) => fn({ execute: async (sql, params) => { captured = { sql, params }; return [[], []]; } }) } });
  const result = await repository.search({ q: '%_\\!', roleId: '4', limit: 20 });
  assert.deepEqual(result, { items: [], nextCursor: null });
  assert.match(captured.sql, /s\.status = 'verified_active'/);
  assert.match(captured.sql, /LIKE \? ESCAPE '!'/);
  assert.equal(captured.params[0], '4');
  assert.deepEqual(captured.params.slice(1, 5), ['real', '%!%!_!\\!!%', '%!%!_!\\!!%', '%!%!_!\\!!%']);
  assert.equal(captured.params.at(-1), 21);
});

test('public search translates contract IT group codes to canonical taxonomy tracks', async () => {
  let sql;
  const repository = createPublicMarketRepository({ dbGateway: { withTransaction: (fn) => fn({ execute: async (query) => { sql = query; return [[], []]; } }) } });
  await repository.search({ itDomain: 'SE', sortBy: 'collectedAt', sortOrder: 'desc', limit: 20 });
  assert.match(sql, /r\.domain_track = 'software_engineering'/u);
  await repository.search({ itDomain: 'CYBER_QA', sortBy: 'collectedAt', sortOrder: 'desc', limit: 20 });
  assert.match(sql, /r\.domain_track IN \('cybersecurity_conditional', 'qa_conditional'\)/u);
});

test('public search rejects unallowlisted query fields and page sizes above 100', async () => {
  const service = createPublicMarketService({ repository: { search: async () => ({ items: [], nextCursor: null }), getJob: async () => null, reports: async () => [], getReport: async () => null } });
  assert.throws(() => service.search({ sortBy: 'password_hash' }), (error) => error instanceof AppError && error.statusCode === 422);
  assert.throws(() => service.search({ limit: '101' }), (error) => error instanceof AppError && error.statusCode === 422);
});

test('public search decodes only canonical compound keyset cursors and binds the selected sort', async () => {
  let received;
  const service = createPublicMarketService({ repository: { search: async (input) => { received = input; return { items: [], nextCursor: null }; }, getJob: async () => null, reports: async () => [], getReport: async () => null } });
  const cursor = Buffer.from(JSON.stringify({ sortBy: 'title', sortOrder: 'asc', value: 'Cloud Engineer', id: '17' })).toString('base64url');
  await service.search({ cursor, sortBy: 'title', sortOrder: 'asc' });
  assert.deepEqual(received.cursor, { sortBy: 'title', sortOrder: 'asc', value: 'Cloud Engineer', id: '17' });
  assert.throws(() => service.search({ cursor: 'not-a-canonical-cursor' }), (error) => error instanceof AppError && error.statusCode === 422);
  assert.throws(() => service.search({ cursor, sortBy: 'title', sortOrder: 'desc' }), (error) => error instanceof AppError && error.statusCode === 422);
});

test('report-interpretation AI uses deterministic gateway adapter and falls back without affecting deterministic reports', async () => {
  const log = [];
  const gateway = createAiUc02Gateway({ adapter: createMockDeterministicAiUc02Adapter(), invocationLogger: { async record(entry) { log.push(entry); } } });
  const interpretation = await gateway.interpret({ requestId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', snapshot: { reportPeriod: '2026-01', geography: 'vn_eligible_remote', itDomain: 'IT_V1', sampleSize: 2, realCount: 0, syntheticCount: 2, unknownFreshnessCount: 2, topMetrics: [{ label: 'Postings', count: 2, ratioPct: '100.0' }] } });
  assert.equal(interpretation.status, 'available');
  assert.equal(interpretation.mode, 'mock_deterministic');
  assert.equal(interpretation.containsSyntheticWarning, true);
  assert.equal(interpretation.containsHiringDisclaimer, true);
  assert.match(interpretation.summaryParagraphs[0], /Báo cáo ghi nhận 2 tin tuyển dụng/u);
  assert.match(interpretation.summaryParagraphs[0], /cỡ mẫu nhỏ/u);
  assert.match(interpretation.summaryParagraphs.join(' '), /không đồng nghĩa với số lượt tuyển thực tế/u);
  assert.match(interpretation.summaryParagraphs.join(' '), /dữ liệu mô phỏng \(synthetic\/demo\)/u);
  assert.deepEqual(interpretation.keyHighlights, ['Postings: 2 tin (100.0%).']);
  assert.match(interpretation.provenanceReminders[0], /0 bản ghi thực và 2 bản ghi mô phỏng; 2 bản ghi chưa rõ độ mới/u);
  assert.equal(log.length, 1);
  assert.equal(log[0].status, 'success');
  assert.equal(log[0].actorUserId, null);
  const emptyMetricsRes = await gateway.interpret({ requestId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', snapshot: { reportPeriod: '2026-11-01–2026-11-30', geography: 'vn_eligible_remote', itDomain: 'IT_V1', sampleSize: 1, realCount: 0, syntheticCount: 1, unknownFreshnessCount: 1, topMetrics: [] } });
  assert.equal(emptyMetricsRes.status, 'available');
  assert.deepEqual(emptyMetricsRes.keyHighlights, ['Chưa có chỉ số tổng hợp hàng đầu (top metric) trong ảnh chụp báo cáo này.']);
  const missingDisclaimer = createAiUc02Gateway({ adapter: { async generate() { return { summaryParagraphs: ['Báo cáo có 2 tin.'], keyHighlights: ['Postings: 2 tin.'], provenanceReminders: ['2 thực, 0 mô phỏng.'], citedNumbers: [2, 0], containsSyntheticWarning: false, containsHiringDisclaimer: true }; } }, invocationLogger: { async record() {} } });
  assert.equal((await missingDisclaimer.interpret({ requestId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', snapshot: { reportPeriod: '2026-01', geography: 'vn', itDomain: 'IT_V1', sampleSize: 2, realCount: 2, syntheticCount: 0, unknownFreshnessCount: 0, topMetrics: [] } })).status, 'fallback_deterministic');
  const invalid = createAiUc02Gateway({ adapter: { async generate() { return { summaryParagraphs: ['There were 99 jobs.'], keyHighlights: [], provenanceReminders: [], citedNumbers: [99], containsSyntheticWarning: false, containsHiringDisclaimer: false }; } }, invocationLogger: { async record() {} } });
  assert.equal((await invalid.interpret({ requestId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', snapshot: { reportPeriod: '2026-01', geography: 'vn', itDomain: 'IT_V1', sampleSize: 2, realCount: 2, syntheticCount: 0, unknownFreshnessCount: 0, topMetrics: [] } })).status, 'fallback_deterministic');
});

test('interpretation uses the selected saved report and returns a fallback without replacing deterministic metrics', async () => {
  const report = { publicId: 'b211c6fd-49ac-443b-8374-e6298c188e7f', period: { start: '2026-01-01', end: '2026-01-31' }, geography: 'vn_eligible_remote', sampleSize: 2, metrics: { topMetrics: [] }, provenance: { sourceNames: [], realCount: 2, syntheticCount: 0, unknownFreshnessCount: 0, geography: 'vn_eligible_remote' } };
  let requestedId;
  const service = createPublicMarketService({ repository: { search: async () => ({}), getJob: async () => null, reports: async () => [report], async getReport(id) { requestedId = id; return report; } }, aiUc02Gateway: { async interpret() { return { status: 'fallback_deterministic', reason: 'ADAPTER_UNAVAILABLE' }; } } });
  const result = await service.interpretReport(report.publicId);
  assert.equal(requestedId, report.publicId);
  assert.equal(result.publicId, report.publicId);
  assert.equal(result.interpretation.status, 'fallback_deterministic');
  assert.deepEqual(result.metrics, report.metrics);
});

test('public market search and reports default to real, support synthetic and all, and reject invalid values', async () => {
  const seen = [];
  const repository = createPublicMarketRepository({
    dbGateway: {
      withTransaction: (fn) => fn({
        execute: async (sql, params) => {
          seen.push({ sql, params });
          return [[], []];
        },
      }),
    },
  });
  const service = createPublicMarketService({ repository });

  // Search: missing datasetType -> real
  await service.search({});
  assert.match(seen.at(-1).sql, /s\.source_kind = \?/u);
  assert.equal(seen.at(-1).params[0], 'real');

  // Search: synthetic
  await service.search({ datasetType: 'synthetic' });
  assert.equal(seen.at(-1).params[0], 'synthetic');

  // Search: all (no source_kind restriction)
  await service.search({ datasetType: 'all' });
  assert.doesNotMatch(seen.at(-1).sql, /s\.source_kind = \?/u);

  // Search: invalid value rejected 422
  assert.throws(() => service.search({ datasetType: 'mixed' }), (err) => err instanceof AppError && err.statusCode === 422);

  // Reports: missing datasetType -> real (excludes synthetic contamination)
  await service.reports({});
  assert.match(seen.at(-1).sql, /d\.source_kind = 'real'/u);
  assert.match(seen.at(-1).sql, /NOT EXISTS .*d\.source_kind = 'synthetic'/u);

  // Reports: synthetic
  await service.reports({ datasetType: 'synthetic' });
  assert.match(seen.at(-1).sql, /d\.source_kind = 'synthetic'/u);

  // Reports: all (no WHERE clause)
  await service.reports({ datasetType: 'all' });
  assert.doesNotMatch(seen.at(-1).sql, /WHERE EXISTS/u);

  // Reports: invalid value rejected 422
  await assert.rejects(() => service.reports({ datasetType: 'invalid' }), (err) => err instanceof AppError && err.statusCode === 422);
});
