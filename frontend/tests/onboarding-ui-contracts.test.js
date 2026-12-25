import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const WELCOME_SRC = readFileSync(new URL('../src/components/onboarding/WelcomeModal.jsx', import.meta.url), 'utf8');
const EXP_SRC = readFileSync(new URL('../src/components/onboarding/OnboardingExperience.jsx', import.meta.url), 'utf8');
const OVERLAY_SRC = readFileSync(new URL('../src/components/onboarding/TourOverlay.jsx', import.meta.url), 'utf8');
const COMPLETION_SRC = readFileSync(new URL('../src/components/onboarding/CompletionModal.jsx', import.meta.url), 'utf8');
const CHECKLIST_SRC = readFileSync(new URL('../src/components/onboarding/OnboardingChecklist.jsx', import.meta.url), 'utf8');
const HINT_SRC = readFileSync(new URL('../src/components/onboarding/ContextualHintBanner.jsx', import.meta.url), 'utf8');
const APP_SRC = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const APP_SHELL_SRC = readFileSync(new URL('../src/components/AppShell.jsx', import.meta.url), 'utf8');
const PUBLIC_SHELL_SRC = readFileSync(new URL('../src/components/PublicShell.jsx', import.meta.url), 'utf8');
const HELP_SRC = readFileSync(new URL('../src/pages/HelpReplayPage.jsx', import.meta.url), 'utf8');
const DASHBOARD_SRC = ['../src/pages/WorkspaceDashboardPage.jsx', '../src/features/dashboard/LearnerDashboard.jsx', '../src/features/dashboard/OrgAdminDashboard.jsx', '../src/features/dashboard/InstructorDashboard.jsx', '../src/features/dashboard/EmployerDashboard.jsx', '../src/features/dashboard/PlatformDashboard.jsx', '../src/features/dashboard/ActionRow.jsx']
  .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
const LOGIN_SRC = readFileSync(new URL('../src/pages/LoginPage.jsx', import.meta.url), 'utf8');
const REGISTER_SRC = readFileSync(new URL('../src/pages/RegisterPage.jsx', import.meta.url), 'utf8');
// The growth page is split into section components; the contracts cover all of them.
const GROWTH_SRC = [new URL('../src/pages/PersonalGrowthPage.jsx', import.meta.url),
  ...readdirSync(new URL('../src/features/growth/', import.meta.url)).map((name) => new URL(`../src/features/growth/${name}`, import.meta.url))]
  .map((url) => readFileSync(url, 'utf8')).join('\n');
const EDU_DASH_SRC = readFileSync(new URL('../src/pages/EducationDashboardPage.jsx', import.meta.url), 'utf8');
const PROPOSALS_SRC = readFileSync(new URL('../src/pages/ImprovementProposalsPage.jsx', import.meta.url), 'utf8');
const MOCK_SRC = readFileSync(new URL('../src/api/mock-adapter.js', import.meta.url), 'utf8');
const BACKEND_SERVICE_SRC = readFileSync(new URL('../../backend/src/modules/onboarding/onboarding.service.js', import.meta.url), 'utf8');
const BACKEND_CATALOG_SRC = readFileSync(new URL('../../backend/src/modules/onboarding/onboarding.catalog.js', import.meta.url), 'utf8');
const BACKEND_SKILL_CHECK_SRC = readFileSync(new URL('../../backend/src/modules/growth/skill-check.catalog.js', import.meta.url), 'utf8');

test('FINAL: zero update announcement strings or version prompts across all shells, onboarding UI, and pages', () => {
  const combined = [
    WELCOME_SRC,
    EXP_SRC,
    OVERLAY_SRC,
    COMPLETION_SRC,
    CHECKLIST_SRC,
    HINT_SRC,
    APP_SRC,
    APP_SHELL_SRC,
    PUBLIC_SHELL_SRC,
    HELP_SRC,
    DASHBOARD_SRC,
    LOGIN_SRC,
    REGISTER_SRC,
  ].join('\n');
  for (const forbidden of [
    'LearnLoop đã cập nhật hướng dẫn mới',
    'Bỏ qua phiên bản này',
    'Phiên bản hướng dẫn',
    'v2.0',
    'v1.0',
    'major update',
    'version history',
    'showMajorUpdatePrompt',
    'dismissMajorTour',
    'dismiss_major_tour',
  ]) {
    assert.ok(!combined.includes(forbidden), `Forbidden update/version string found in user-facing UI: ${forbidden}`);
  }
  assert.ok(!/showMajorUpdatePrompt\s*:\s*true/u.test(BACKEND_SERVICE_SRC), 'Backend must never emit showMajorUpdatePrompt: true');
  assert.ok(!/showMajorUpdatePrompt\s*:\s*true/u.test(MOCK_SRC), 'Mock adapter must never emit showMajorUpdatePrompt: true');
});

test('Vietnamese Localization Contract: Skill Check, You Said–We Did, internal labels localized and LearnLoop brand preserved', () => {
  const localizedUi = [GROWTH_SRC, HELP_SRC, EDU_DASH_SRC, PROPOSALS_SRC, APP_SRC, APP_SHELL_SRC, BACKEND_CATALOG_SRC].join('\n');
  assert.ok(!localizedUi.includes('Skill Check'), 'User-facing copy must use "Tự đánh giá kỹ năng" instead of "Skill Check"');
  assert.ok(!localizedUi.includes('You Said–We Did'), 'User-facing copy must use "Bạn nói – Chúng tôi thực hiện" instead of "You Said–We Did"');
  assert.ok(!APP_SRC.includes('Mock API'), 'User-facing banner must not expose internal "Mock API" label');
  assert.ok(GROWTH_SRC.includes('Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.'));
  assert.ok(BACKEND_SKILL_CHECK_SRC.includes('Tự đánh giá kỹ năng chỉ mang tính tham khảo, không phải là chứng chỉ hoặc văn bằng chuyên môn.'));
  assert.ok(WELCOME_SRC.includes('LearnLoop'));
});

test('WelcomeModal uses exact friendly copy and PENDING starts strictly at index 0', () => {
  assert.ok(WELCOME_SRC.includes('Chào mừng bạn đến với LearnLoop!'));
  assert.ok(WELCOME_SRC.includes('Bắt đầu khám phá'));
  assert.ok(WELCOME_SRC.includes('Để sau'));
  assert.match(EXP_SRC, /onboardingStatus === 'IN_PROGRESS'\s*\?\s*findResumeIndex\(candidates, currentData\.resumeStepKey\)\s*:\s*0/u);
});

test('Tour persistence: OnboardingExperience is mounted at App router level so PublicShell transitions never unmount it', () => {
  assert.ok(APP_SRC.includes('<OnboardingExperience />'));
  assert.ok(!APP_SHELL_SRC.includes('<OnboardingExperience'));
  assert.ok(APP_SHELL_SRC.includes('id="ll-onboarding-inline-slot"'));
  assert.ok(PUBLIC_SHELL_SRC.includes('id="ll-onboarding-inline-slot"'));
});

test('Role permission parity: backend catalog and mock adapter match tour keys 1:1 and exclude unauthorized mentor analytics', () => {
  const backendKeys = [...BACKEND_CATALOG_SRC.matchAll(/key:\s*'(tour\.[a-z0-9_.-]+)'/gu)].map((m) => m[1]).sort();
  const mockKeys = [...MOCK_SRC.matchAll(/key:\s*'(tour\.[a-z0-9_.-]+)'/gu)].map((m) => m[1]).sort();
  assert.deepEqual(mockKeys, backendKeys, 'Mock adapter tour keys must match backend onboarding catalog 1:1');
  assert.match(BACKEND_CATALOG_SRC, /key:\s*'tour\.instructor_education'[\s\S]*?roles:\s*\['instructor'\]/u);
  assert.match(BACKEND_CATALOG_SRC, /key:\s*'tour\.group_moderator_queue'[\s\S]*?roles:\s*\['group_moderator'\]/u);
});
