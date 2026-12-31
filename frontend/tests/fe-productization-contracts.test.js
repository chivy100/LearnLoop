import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  cleanSyntheticTitle,
  formatUserBadgeName,
  formatUserGreeting,
  formatWorkspaceName,
  getInitials,
  isBackendConnectionError,
  isPlaceholderDisplayName,
} from '../src/components/ui/display-hygiene.js';
import { resolveDashboardArchetype } from '../src/pages/dashboard-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FE_ROOT = path.resolve(__dirname, '..');

function readRel(rel) {
  return readFileSync(path.join(FE_ROOT, rel), 'utf8');
}

test('default dev script runs backend mode and explicit dev:mock enables mock mode', () => {
  const pkg = JSON.parse(readRel('package.json'));
  assert.match(pkg.scripts.dev, /--mode backend/);
  assert.match(pkg.scripts['dev:backend'], /--mode backend/);
  assert.match(pkg.scripts['dev:mock'], /--mode mock/);
  assert.doesNotMatch(pkg.scripts.dev, /--mode mock/);
});

test('mock adapter is guarded behind DEV and __LEARNLOOP_MOCK_API__ in client.js', () => {
  const client = readRel('src/api/client.js');
  assert.match(client, /import\.meta\.env\?\.DEV.*__LEARNLOOP_MOCK_API__/);
});

test('official two-line brand slogan is applied and old slogan is removed', () => {
  const authPanel = readRel('src/components/AuthBrandPanel.jsx');
  const logo = readRel('src/components/BrandLogo.jsx');
  const html = readRel('index.html');
  const help = readRel('src/pages/HelpReplayPage.jsx');
  for (const source of [authPanel, logo, html]) {
    assert.match(source, /HỌC TẬP THÔNG MINH/);
    assert.match(source, /VỮNG BƯỚC HÀNH TRÌNH/);
    assert.doesNotMatch(source, /Học đúng hướng/i);
    assert.doesNotMatch(source, /Phát triển có minh chứng/i);
    assert.doesNotMatch(source, /Kết nối người học/i);
  }
  assert.doesNotMatch(help, /Học đúng hướng/i);
  assert.doesNotMatch(help, /Phát triển có minh chứng/i);
});

test('display-hygiene cleans placeholder names, synthetic tags, and leading capitalization naturally', () => {
  assert.equal(isPlaceholderDisplayName('Sample Learner'), false);
  assert.equal(isPlaceholderDisplayName('Demo Nguyễn'), false);
  assert.equal(isPlaceholderDisplayName('SYNTHETIC_DEMO User'), true);
  assert.equal(isPlaceholderDisplayName('Nguyễn Minh An'), false);
  assert.equal(formatUserGreeting('SYNTHETIC_DEMO User'), 'Chào mừng bạn trở lại');
  assert.equal(formatUserGreeting('Nguyễn Minh An'), 'Xin chào Nguyễn Minh An');
  assert.equal(formatUserBadgeName('SYNTHETIC_DEMO User'), 'Tài khoản của bạn');
  assert.equal(formatUserBadgeName('Sample Learner'), 'Sample Learner');
  assert.equal(formatWorkspaceName('Trường Đại học A (SYNTHETIC_DEMO)'), 'Trường Đại học A');
  assert.equal(cleanSyntheticTitle('Backend Engineer (SYNTHETIC_DEMO)'), 'Backend Engineer');
  assert.equal(cleanSyntheticTitle('Demo Nguyễn'), 'Demo Nguyễn');
  assert.equal(cleanSyntheticTitle('DEMO study group'), 'Study group');
  assert.equal(cleanSyntheticTitle('SYNTHETIC_DEMO public study group.'), 'Public study group.');
  assert.equal(cleanSyntheticTitle('SYNTHETIC_DEMO academic fixture only; not a real hiring measure.'), 'Academic fixture only; not a real hiring measure.');
  assert.equal(getInitials('Nguyễn Minh An'), 'NA');
  assert.equal(isBackendConnectionError({ code: 'ERR_NETWORK' }), true);
  assert.equal(isBackendConnectionError({ response: { status: 500, data: {} } }), true);
  assert.equal(isBackendConnectionError({ response: { status: 500, data: { error: { code: 'INTERNAL_ERROR' } } } }), false);
  assert.equal(isBackendConnectionError({ response: { status: 404 } }), false);
});

test('LoginPage uses warning semantic for offline/recovery messages and AuthBrandPanel includes compact privacy dialog', () => {
  const login = readRel('src/pages/LoginPage.jsx');
  const panel = readRel('src/components/AuthBrandPanel.jsx');
  assert.match(login, /StatusNotice variant="warning"/);
  assert.match(login, /retrySessionRecovery/);
  assert.doesNotMatch(login, /<p className="notice mt-3"/);
  // The commitments open above their own button and close on Escape or an outside press.
  assert.match(panel, /aria-expanded=\{privacyOpen\}/);
  assert.match(panel, /event\.key === 'Escape'/);
  assert.match(panel, /Cam kết quyền riêng tư/);
  assert.match(readRel('src/styles.css'), /prefers-reduced-motion: reduce[\s\S]*auth-ring-node/);
});

test('MarketJobsPage portals full-height job detail drawer with Escape handling', () => {
  const jobs = readRel('src/pages/MarketJobsPage.jsx');
  assert.match(jobs, /createPortal\(/);
  // Escape, the focus trap and focus return come from the shared modal hook.
  assert.match(jobs, /useModalFocus\(Boolean\(selectedJob\), drawerRef/);
  assert.match(readRel('src/components/ui/use-modal-focus.js'), /event\.key === 'Escape'/);
});

test('dashboard-model maps platform, org, and personal roles accurately', () => {
  assert.equal(resolveDashboardArchetype({ platformRoles: ['platform_admin'], activeContext: null }), 'platform_admin');
  assert.equal(resolveDashboardArchetype({ platformRoles: ['platform_moderator'], activeContext: null }), 'platform_moderator');
  assert.equal(resolveDashboardArchetype({ platformRoles: [], activeContext: { organizationStatus: 'approved', roles: ['org_admin'] } }), 'org_admin');
  assert.equal(resolveDashboardArchetype({ platformRoles: [], activeContext: { organizationStatus: 'approved', roles: ['instructor'] } }), 'instructor_mentor');
  assert.equal(resolveDashboardArchetype({ platformRoles: [], activeContext: { organizationStatus: 'approved', roles: ['mentor'] } }), 'instructor_mentor');
  assert.equal(resolveDashboardArchetype({ platformRoles: [], activeContext: { organizationStatus: 'approved', roles: ['employer'] } }), 'employer');
  assert.equal(resolveDashboardArchetype({ platformRoles: [], activeContext: null }), 'learner');
});

test('WelcomeModal uses accessible Dialog overlay with BrandLogo', () => {
  const src = readRel('src/components/onboarding/WelcomeModal.jsx');
  assert.match(src, /import Dialog from '\.\.\/ui\/dialog\.jsx'/);
  assert.match(src, /<Dialog\b/);
  assert.match(src, /<BrandLogo\b/);
});

test('HelpReplayPage provides searchable role-guided Help Center with interactive replay and proper search id/name', () => {
  const src = readRel('src/pages/HelpReplayPage.jsx');
  assert.match(src, /Mở hướng dẫn tương tác/);
  assert.match(src, /<Tabs\b/);
  assert.match(readRel('src/components/ui/tabs.jsx'), /role="tablist"/);
  assert.match(src, /id="help-search"/);
  assert.match(src, /name="helpSearch"/);
  assert.match(src, /to: '\/growth\/pulses'/);
  assert.match(src, /learnloop:onboarding-replay/);
});

test('CommunityPage uses Dialog composer and avoids window.confirm and direct apiClient', () => {
  const src = ['pages/CommunityPage.jsx', 'features/community/GroupThread.jsx', 'features/community/GroupDiscovery.jsx', 'features/community/CommunityDialogs.jsx', 'features/community/community-shared.js'].map((f) => readRel(`src/${f}`)).join('\n');
  assert.match(src, /<Dialog\b/);
  assert.doesNotMatch(src, /window\.confirm/);
  assert.doesNotMatch(src, /apiClient\./);
  assert.match(src, /name="communitySearch"/);
  assert.match(src, /name="reportReason"/);
});

test('global motion system defines chart/draw/pop keyframes and honors prefers-reduced-motion', () => {
  const css = readRel('src/styles.css');
  assert.match(css, /@keyframes ll-bar-grow/);
  assert.match(css, /@keyframes ll-draw-line/);
  assert.match(css, /@keyframes ll-pop/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /height: 100dvh;/);
});

test('deleting a journal entry asks for confirmation before any request', () => {
  const section = readRel('src/features/growth/JournalSection.jsx');
  const dialog = readRel('src/components/ConfirmDeleteDialog.jsx');
  assert.match(section, /onClick=\{\(\) => setPendingDelete\(journal\)\}/);
  assert.doesNotMatch(section, /deleteJournal/);
  assert.match(dialog, /<Dialog\b/);
  assert.match(dialog, /if \(inFlight\.current\) return;/);
  assert.doesNotMatch(dialog, /window\.confirm/);
});

test('every permanent delete in personal growth is confirmed first', () => {
  for (const name of ['GoalsSection', 'RoadmapSection', 'SkillsSection']) {
    const section = readRel(`src/features/growth/${name}.jsx`);
    assert.match(section, /askDelete\(\{/);
    assert.doesNotMatch(section, /submit\([^\n]*growthApi\.delete/);
  }
});

test('organization-only groups pick the organization from the account, never a typed ID', () => {
  const src = readRel('src/features/community/CommunityDialogs.jsx');
  assert.match(src, /<select id="community-group-org-id"/);
  assert.doesNotMatch(src, /<Input id="community-group-org-id"/);
});
