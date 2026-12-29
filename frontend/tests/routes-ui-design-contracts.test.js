import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeAiMode } from '../src/components/ui/ai-mode-model.js';
import { extractPublicProfileFields, filterPublicTaxonomy } from '../src/pages/public-profile-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(frontendRoot, relPath), 'utf8');
}

function listFilesRecursive(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

test('describeAiMode strictly reflects meta.ai and never claims fallback/mock/unknown as live LLM', () => {
  const live = describeAiMode({ mode: 'local_ollama', endpoint: 'http://127.0.0.1:11434' });
  assert.equal(live.isLiveLocalLlm, true);
  assert.equal(live.tone, 'success');
  assert.doesNotMatch(`${live.label} ${live.detail}`, /127\.0\.0\.1|11434|http:/i);

  const fallback = describeAiMode({ mode: 'fallback_deterministic', fallbackReason: 'LOCAL_RUNTIME_UNAVAILABLE' });
  assert.equal(fallback.isLiveLocalLlm, false);
  assert.equal(fallback.tone, 'warning');
  assert.match(fallback.label, /Dự phòng/);

  const mock = describeAiMode({ mode: 'mock_deterministic' });
  assert.equal(mock.isLiveLocalLlm, false);
  assert.equal(mock.tone, 'info');
  assert.doesNotMatch(mock.label, /Demo\/Test/i);
  assert.match(mock.label, /quy tắc/i);

  const disabled = describeAiMode({ mode: 'disabled', fallbackReason: 'AI_DISABLED' });
  assert.equal(disabled.isLiveLocalLlm, false);
  assert.equal(disabled.tone, 'neutral');

  const unknownReason = describeAiMode({ mode: 'fallback_deterministic', fallbackReason: 'C:\\secret\\path' });
  assert.doesNotMatch(unknownReason.detail, /secret|C:\\/i);

  const missing = describeAiMode(null);
  assert.equal(missing.mode, 'unknown');
  assert.equal(missing.isLiveLocalLlm, false);
});

test('extractPublicProfileFields strictly allowlists public DTO fields', () => {
  const result = extractPublicProfileFields({
    displayName: '  Nguyễn Minh  ',
    headline: 'Kỹ sư Backend',
    bio: 'Quan tâm Node.js và MySQL',
    email: 'secret@example.test',
    privateJournals: [{ title: 'Hidden' }],
    skills: ['internal'],
    goals: ['private'],
  });
  assert.deepEqual(Object.keys(result).sort(), ['bio', 'displayName', 'headline']);
  assert.equal(result.displayName, 'Nguyễn Minh');
  assert.equal('email' in result, false);
  assert.equal(extractPublicProfileFields(null), null);
});

test('filterPublicTaxonomy filters roles, skills, and aliases by query and domain track', () => {
  const catalog = {
    roles: [
      { id: '1', code: 'software-engineer', name: 'Software Engineer', domainTrack: 'software_engineering' },
      { id: '2', code: 'cloud-ops', name: 'Cloud Ops', domainTrack: 'cloud_infrastructure' },
    ],
    skills: [
      { id: '10', code: 'sql', name: 'SQL', category: 'data' },
      { id: '11', code: 'docker', name: 'Docker', category: 'infra' },
    ],
    aliases: [
      { id: '100', canonicalSkillId: '10', alias: 'Structured Query Language', normalized: 'structured query language' },
      { id: '101', canonicalSkillId: '11', alias: 'Container Engine', normalized: 'container engine' },
    ],
  };

  const trackFiltered = filterPublicTaxonomy(catalog, { track: 'cloud_infrastructure' });
  assert.equal(trackFiltered.roles.length, 1);
  assert.equal(trackFiltered.roles[0].code, 'cloud-ops');

  const queryFiltered = filterPublicTaxonomy(catalog, { query: 'sql' });
  assert.equal(queryFiltered.skills.length, 1);
  assert.equal(queryFiltered.skills[0].code, 'sql');
  assert.equal(queryFiltered.aliases.length, 1);
  assert.equal(queryFiltered.aliases[0].canonicalSkillId, '10');
});

test('refactored pages contain zero direct apiClient calls and zero window.confirm calls', () => {
  const refactoredPages = [
    'src/pages/PersonalGrowthPage.jsx',
    'src/features/growth/GapAnalysisSection.jsx',
    'src/features/growth/GoalsSection.jsx',
    'src/features/growth/JournalSection.jsx',
    'src/features/growth/ProfileSection.jsx',
    'src/features/growth/RoadmapSection.jsx',
    'src/features/growth/SkillCheckQuiz.jsx',
    'src/features/growth/SkillChecksSection.jsx',
    'src/features/growth/SkillsSection.jsx',
    'src/features/growth/growth-shared.js',
    'src/pages/CommunityPage.jsx',
    'src/pages/EvidenceReviewPage.jsx',
    'src/pages/ModerationQueuePage.jsx',
  ];
  for (const pagePath of refactoredPages) {
    const content = readRel(pagePath);
    assert.doesNotMatch(content, /\bapiClient\./, `${pagePath} must not call apiClient directly`);
  }

  const community = ['pages/CommunityPage.jsx', 'features/community/GroupThread.jsx', 'features/community/GroupDiscovery.jsx', 'features/community/CommunityDialogs.jsx', 'features/community/community-shared.js'].map((f) => readRel(`src/${f}`)).join('\n');
  assert.doesNotMatch(community, /\bwindow\.confirm\s*\(/);
  assert.match(community, /<Dialog\b/);
});

test('design system enforces Be Vietnam Pro text, Bricolage Grotesque headings, dark theme tokens, motion tokens, OFL licenses, and zero CDN font URLs', () => {
  const styles = readRel('src/styles.css');
  assert.match(styles, /--ll-subtle\s*:/);
  assert.match(styles, /--ll-border-hairline\s*:/);
  assert.match(styles, /--motion-fast\s*:/);
  assert.match(styles, /--motion-standard\s*:/);
  assert.match(styles, /--motion-emphasis\s*:/);
  assert.match(styles, /:root\[data-theme="dark"\]/);
  assert.match(styles, /\.font-editorial\b/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(styles, /Be Vietnam Pro/);
  assert.doesNotMatch(styles, /font-family:[^;]*\bInter\b/);
  assert.doesNotMatch(styles, /shadow-sm/);

  const bodyBlock = styles.match(/body\s*\{[\s\S]*?\}/);
  assert.ok(bodyBlock, 'body CSS block must exist');
  assert.doesNotMatch(bodyBlock[0], /radial-gradient/i);

  const fontDir = path.join(frontendRoot, 'src/assets/fonts');
  const fontFiles = fs.readdirSync(fontDir);
  const woff2Files = fontFiles.filter((name) => name.endsWith('.woff2'));
  assert.equal(woff2Files.length, 14, 'Expected 14 self-hosted .woff2 subsets (Be Vietnam Pro 400/500/600/700, Newsreader 400/600, Bricolage Grotesque 600-800, vi+latin)');
  assert.equal(woff2Files.some((name) => name.startsWith('inter-')), false, 'Inter .woff2 files must be removed after Be Vietnam Pro amendment');
  assert.ok(fontFiles.includes('LICENSE-BeVietnamPro-OFL.txt'));
  assert.ok(fontFiles.includes('LICENSE-Newsreader-OFL.txt'));
  assert.ok(fontFiles.includes('LICENSE-BricolageGrotesque-OFL.txt'));
  assert.match(styles, /Bricolage Grotesque/);
  assert.ok(fontFiles.includes('ATTRIBUTION.md'));

  const fontsCss = readRel('src/fonts.css');
  assert.equal((fontsCss.match(/@font-face/g) || []).length, 14);
  assert.equal((fontsCss.match(/font-display:\s*swap/g) || []).length, 14);
  assert.doesNotMatch(fontsCss, /https?:\/\//i);

  const indexHtml = readRel('index.html');
  assert.match(indexHtml, /<html\s+lang="vi"/);
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/i);

  for (const file of listFilesRecursive(path.join(frontendRoot, 'src'))) {
    if (!/\.(js|jsx|css|html)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      text,
      /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/i,
      `External font CDN URL found in ${path.relative(frontendRoot, file)}`,
    );
  }
});

test('App.jsx uses lazy loading, PublicShell, AuthBrandPanel, zero nested main in shell pages, and all 4 approved P4 routes', () => {
  const app = readRel('src/App.jsx');
  assert.match(app, /\blazy\s*\(/);
  assert.match(app, /<Suspense\b/);
  assert.match(app, /<PublicShell\s*\/>/);
  assert.match(app, /<AuthBrandPanel\s*\/>/);
  assert.match(app, /path="\/orgs\/:orgId\/shared-journals\/:journalId"/);
  assert.match(app, /path="\/profiles\/:publicUserRef"/);
  assert.match(app, /path="\/market\/taxonomy"/);
  assert.match(app, /path="\/account-suspended"/);

  const suspendedLine = app.split(/\r?\n/).find((line) => line.includes('path="/account-suspended"'));
  assert.ok(suspendedLine);
  assert.doesNotMatch(suspendedLine, /RequireAuth|GuestOnlyRoute/);

  for (const nestedCheck of [
    'src/pages/PublicProfilePage.jsx',
    'src/pages/SharedJournalPage.jsx',
    'src/pages/PublicTaxonomyPage.jsx',
    'src/pages/CommunityPage.jsx',
    'src/pages/ModerationQueuePage.jsx',
  ]) {
    assert.doesNotMatch(readRel(nestedCheck), /<main\b/, `${nestedCheck} must not render nested <main> inside Shell`);
  }

  const taxonomyPage = readRel('src/pages/TaxonomyPage.jsx');
  assert.doesNotMatch(taxonomyPage, /\(mock_deterministic\)/);
  assert.match(taxonomyPage, /<AiModeBadge\b/);

  const marketReports = readRel('src/pages/MarketReportsPage.jsx');
  assert.match(marketReports, /<DataTable\b/);
  assert.match(marketReports, /<AiModeBadge\b/);
  assert.match(marketReports, /report\.metrics\?\.topSkill/);
  assert.match(marketReports, /không quy đổi thành chỉ số tỷ trọng tổng hợp/);
  assert.match(marketReports, /chưa đủ số liệu tổng hợp/);
  assert.doesNotMatch(app, /path="\/dashboard"/);
});
