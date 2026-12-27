import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const APP_JSX = path.join(ROOT, 'frontend/src/App.jsx');
const APP_SHELL_JSX = path.join(ROOT, 'frontend/src/components/AppShell.jsx');
const CATALOG_JS = path.join(ROOT, 'backend/src/modules/onboarding/onboarding.catalog.js');

const EXPECTED_ANCHORS = [
  'app.home',
  'app.account',
  'growth.career_goals',
  'support.case_queue',
  'organization.direct_assignment',
  'market.aggregate_insights',
  'platform.review',
];

test('AppShell.jsx renders all 7 canonical onboarding tour anchors with role guards intact', async () => {
  const [shell, catalog] = await Promise.all([
    fs.readFile(APP_SHELL_JSX, 'utf8'),
    fs.readFile(CATALOG_JS, 'utf8'),
  ]);

  for (const anchor of EXPECTED_ANCHORS) {
    assert.ok(catalog.includes(`anchor: '${anchor}'`), `catalog must define anchor ${anchor}`);
    const matches = shell.match(new RegExp(`data-tour-anchor="${anchor.replaceAll('.', '\\.')}"`, 'g')) ?? [];
    assert.equal(matches.length, 1, `AppShell.jsx must render data-tour-anchor="${anchor}" exactly once`);
  }

  assert.match(shell, /mayOpen\('cases'\)[\s\S]*data-tour-anchor="support\.case_queue"/);
  assert.match(shell, /roles\?\.includes\('org_admin'\)[\s\S]*data-tour-anchor="organization\.direct_assignment"/);
  assert.match(shell, /includes\('platform_moderator'\)[\s\S]*data-tour-anchor="platform\.review"/);
  assert.match(shell, /to="\/market\/reports"[^>]*data-tour-anchor="market\.aggregate_insights"/);
});

test('OnboardingExperience is mounted once at router level and AppShell keeps its inline slot outside Outlet', async () => {
  const [app, shell] = await Promise.all([fs.readFile(APP_JSX, 'utf8'), fs.readFile(APP_SHELL_JSX, 'utf8')]);
  // Mounted after the route tree so tour state survives AppShell <-> PublicShell transitions.
  assert.equal((app.match(/<OnboardingExperience\s*\/>/g) ?? []).length, 1);
  assert.ok(app.indexOf('<OnboardingExperience />') > app.indexOf('</Suspense>', app.indexOf('</Routes>')));
  assert.equal((shell.match(/<OnboardingExperience/g) ?? []).length, 0);
  assert.equal((shell.match(/id="ll-onboarding-inline-slot"/g) ?? []).length, 1);
  const outletIdx = shell.indexOf('<Outlet />');
  const mainCloseIdx = shell.indexOf('</main>');
  const slotIdx = shell.indexOf('id="ll-onboarding-inline-slot"');
  assert.ok(outletIdx > 0 && mainCloseIdx > outletIdx && slotIdx > mainCloseIdx);
});

test('App.jsx registers all Identity-Onboarding routes with zero duplicate paths', async () => {
  const app = await fs.readFile(APP_JSX, 'utf8');
  const routePaths = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(routePaths).size, routePaths.length, `Duplicate route paths found: ${routePaths.join(', ')}`);

  for (const required of [
    '/app',
    '/settings/account',
    '/orgs/:orgId/admin/members',
    '/orgs/:orgId/admin/audit-logs',
    '/platform-admin/orgs',
    '/platform-admin/users',
    '/platform-admin/audit-logs',
    '/community',
    '/community/groups/:groupId',
    '/community/groups/:groupId/moderation',
    '/platform-admin/moderation',
    '/growth/pulses',
    '/growth/*',
    '/orgs/:orgId/reviews/evidence',
    '/orgs/:orgId/support/pulses',
    '/orgs/:orgId/support/feedback',
    '/orgs/:orgId/support/cases',
    '/me/feedback-cases',
    '/platform-admin/support-audit',
    '/orgs/:orgId/education/analytics',
    '/orgs/:orgId/education/proposals',
    '/market/jobs',
    '/market/reports',
    '/market/watchlists',
    '/platform-admin/market/sources',
    '/platform-admin/market/imports',
    '/platform-admin/market/taxonomy',
    '/help',
  ]) {
    assert.ok(routePaths.includes(required), `App.jsx missing route ${required}`);
  }
});
