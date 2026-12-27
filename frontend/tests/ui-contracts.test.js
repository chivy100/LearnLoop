import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('WatchlistsPage adds postings from the search and roles or skills from the picker', () => {
  const src = read('../src/pages/WatchlistsPage.jsx');
  assert.equal(src.includes("useState('role:1')"), false, 'must not hardcode role:1');
  assert.match(src, /datasetType:\s*'all'/u);
  // Postings are added from search results only; the picker offers roles and skills.
  assert.equal(/<option[^>]*job:/u.test(src), false);
  // An empty box clears the results instead of listing every posting, per list.
  assert.match(src, /if \(!value\.trim\(\)\) clearSearch\(listId\)/u);
  assert.match(src, /if \(!query\) \{ clearSearch\(listId\); return; \}/u);
  assert.match(src, /searches\[item\.id\]\.cursor/u);
  assert.match(src, /resolveSavedJobs/u);
});

test('HelpReplayPage accurately separates platform_admin from community moderation roles', () => {
  const src = read('../src/pages/HelpReplayPage.jsx');
  assert.equal(src.includes('nhập dữ liệu CSV và xử lý báo cáo cộng đồng'), false);
  assert.match(src, /Điều phối viên nhóm hoặc Điều phối viên nền tảng xử lý/u);
});

test('AuditLogViewerPage & OrgMemberAssignmentPage persist list/filter/pagination state in URL and ListControls syncs search box', () => {
  const audit = read('../src/pages/AuditLogViewerPage.jsx');
  const members = read('../src/pages/OrgMemberAssignmentPage.jsx');
  const controls = read('../src/components/ui/list-controls.jsx');
  assert.match(audit, /useSearchParams/u);
  assert.match(audit, /resetFilters/u);
  assert.match(audit, /writeAuditQueryParams/u);
  assert.match(members, /useSearchParams/u);
  assert.match(members, /writeMemberQueryParams/u);
  assert.match(controls, /useEffect\(\(\) => \{ setTerm\(list\.q\); \}, \[list\.q\]\);/u);
});

test('MarketJobsPage card view uses accessible semantic buttons without clickable article wrapper', () => {
  const src = read('../src/pages/MarketJobsPage.jsx');
  assert.equal(/<article[^>]*onClick=/u.test(src), false, 'article must not have onClick handler');
  assert.match(src, /aria-label=\{t\('Xem chi tiết tin tuyển dụng: \{title\}'/u);
  assert.match(src, /t\('Xem chi tiết'\)/u);
});

test('CaseHandlerQueuePage and EducationDashboardPage do not leak raw English enum codes', () => {
  const queue = read('../src/pages/CaseHandlerQueuePage.jsx');
  const edu = read('../src/pages/EducationDashboardPage.jsx');
  assert.equal(queue.includes("t('Lý do ({nextStatus})'"), false);
  assert.match(queue, /t\('Lý do từ chối'\)/u);
  assert.match(queue, /t\('Lý do đóng hồ sơ'\)/u);
  assert.equal(edu.includes("t('{suppressionState} —"), false);
  assert.match(edu, /getSuppressionBadge\(snapshotResult\)\.label/u);
});

test('EducationDashboardPage surfaces topics errors with retry and validates correctionVersion strictly on both load & snapshot persist', () => {
  const src = read('../src/pages/EducationDashboardPage.jsx');
  assert.match(src, /const \[topicsError, setTopicsError\] = useState\(null\);/u);
  assert.match(src, /const \[topicsLoading, setTopicsLoading\] = useState\(false\);/u);
  assert.equal(/catch\s*\{\s*setTopicsData\(null\);\s*\}/u.test(src), false, 'must not silently swallow topics error');
  assert.match(src, /function parseStrictCorrectionVersion\(raw\)/u);
  const calls = src.match(/parseStrictCorrectionVersion\(correctionVersion\)/gu) || [];
  assert.ok(calls.length >= 2, 'must validate correctionVersion in both loadAnalytics and handlePersistSnapshot');
});

test('GroupThread shows total count, MarketReportsPage distinguishes CSV_IMPORTED, EducationStructurePage paginates/searches >100 members', () => {
  const thread = read('../src/features/community/GroupThread.jsx');
  const reports = read('../src/pages/MarketReportsPage.jsx');
  const structure = read('../src/pages/EducationStructurePage.jsx');
  assert.match(thread, /thread\.pagination\?\.total \?\? thread\.posts\.length/u);
  assert.match(reports, /'CSV_IMPORTED'/u);
  assert.match(structure, /loadMoreMembers/u);
  assert.match(structure, /searchMembers/u);
  assert.match(structure, /members\.length < membersPagination\.total/u);
});

test('FeedbackCasesPage withdrawal, CaseHandlerQueuePage reassignment, and resolveMarketDatasetMode precedence', async () => {
  const feedbackPage = read('../src/pages/FeedbackCasesPage.jsx');
  const handlerPage = read('../src/pages/CaseHandlerQueuePage.jsx');
  assert.match(feedbackPage, /Rút phản hồi/u);
  assert.match(feedbackPage, /!item\.isAssigned/u);
  assert.match(handlerPage, /purpose: 'support_handler'/u);
  assert.match(handlerPage, /feedbackApi\.assign/u);
  assert.match(handlerPage, /Phân công lại/u);

  const { resolveMarketDatasetMode } = await import('../src/features/market/market-dataset-mode.js');
  // 1. Fresh session, no URL param -> default real.
  assert.deepEqual(resolveMarketDatasetMode({ urlParam: null, storedMode: null, navigationType: 'PUSH' }), { mode: 'real', shouldSyncUrl: false });
  // 2. Explicit URL query param always wins over session storage (including POP).
  assert.deepEqual(resolveMarketDatasetMode({ urlParam: 'real', storedMode: 'synthetic', navigationType: 'POP' }), { mode: 'real', shouldSyncUrl: false });
  assert.deepEqual(resolveMarketDatasetMode({ urlParam: 'all', storedMode: 'real', navigationType: 'PUSH' }), { mode: 'all', shouldSyncUrl: false });
  // 3. Browser Back/Forward (POP) to bare URL without query param honors bare URL as 'real' default (never overwrites history).
  assert.deepEqual(resolveMarketDatasetMode({ urlParam: null, storedMode: 'synthetic', navigationType: 'POP' }), { mode: 'real', shouldSyncUrl: false });
  // 4. Cross-page link navigation (PUSH) without query param restores user's active session choice.
  assert.deepEqual(resolveMarketDatasetMode({ urlParam: null, storedMode: 'synthetic', navigationType: 'PUSH' }), { mode: 'synthetic', shouldSyncUrl: true });
});
