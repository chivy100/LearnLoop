import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findResumeIndex,
  findTourAnchor,
  groupTourSections,
  isNoGuideForThisPage,
  prepareTourSteps,
  resolveOnboardingRoute,
  waitForTourAnchor,
} from '../src/components/onboarding/tour-steps.js';

test('tour anchor lookup ignores hidden, inert and aria-hidden anchors', () => {
  const visible = { isConnected: true, getAttribute: (name) => name === 'data-tour-anchor' ? 'app.home' : null, closest: () => null };
  const hidden = { isConnected: true, getAttribute: (name) => name === 'data-tour-anchor' ? 'app.account' : null, closest: () => ({}) };
  const root = { querySelectorAll: () => [hidden, visible] };
  assert.equal(findTourAnchor('app.home', root), visible);
  assert.equal(findTourAnchor('app.account', root), null);
  assert.equal(findTourAnchor('missing', root), null);
});

test('tour anchor lookup ignores anchors with no rendered box', () => {
  const hiddenByLayout = {
    isConnected: true,
    getAttribute: (name) => name === 'data-tour-anchor' ? 'app.hidden' : null,
    closest: () => null,
    getClientRects: () => [],
  };
  const root = { querySelectorAll: () => [hiddenByLayout] };
  assert.equal(findTourAnchor('app.hidden', root), null);
});

test('resolveOnboardingRoute expands :orgId safely and rejects org routes without context', () => {
  assert.equal(resolveOnboardingRoute('/market/jobs'), '/market/jobs');
  assert.equal(resolveOnboardingRoute('/orgs/:orgId/admin/members', 'abc-123'), '/orgs/abc-123/admin/members');
  assert.equal(resolveOnboardingRoute('/orgs/:orgId/admin/members', null), null);
  assert.equal(resolveOnboardingRoute(null, 'abc'), null);
});

test('groupTourSections and findResumeIndex compute accurate jump positions', () => {
  const steps = [
    { key: 'a', section: 'navigation', sectionLabel: 'Điều hướng', progressStatus: 'completed' },
    { key: 'b', section: 'navigation', sectionLabel: 'Điều hướng', progressStatus: null },
    { key: 'c', section: 'modules', sectionLabel: 'Phân hệ', progressStatus: null },
  ];
  assert.deepEqual(groupTourSections(steps), [
    { key: 'navigation', label: 'Điều hướng', firstIndex: 0, stepCount: 2 },
    { key: 'modules', label: 'Phân hệ', firstIndex: 2, stepCount: 1 },
  ]);
  assert.equal(findResumeIndex(steps, 'c'), 2);
  assert.equal(findResumeIndex(steps, null), 1);
  assert.equal(findResumeIndex(steps, 'nonexistent'), 1);
});

test('waitForTourAnchor polls briefly until lazy anchor mounts', async () => {
  let checks = 0;
  const target = { ok: true };
  const found = await waitForTourAnchor('lazy.anchor', {
    timeoutMs: 300,
    intervalMs: 20,
    finder: () => (++checks >= 3 ? target : null),
  });
  assert.equal(found, target);
  assert.ok(checks >= 3);
});

test('missing tour anchors are persisted as skipped; completed steps are not downgraded', async () => {
  const updates = [];
  const result = await prepareTourSteps([
    { key: 'tour.visible', anchor: 'visible', progressStatus: null },
    { key: 'tour.hidden', anchor: 'hidden', progressStatus: null },
    { key: 'tour.already-complete', anchor: 'removed', progressStatus: 'completed' },
  ], (anchor) => anchor === 'visible', async (stepKey) => updates.push(stepKey));
  assert.deepEqual(result.available.map((step) => step.key), ['tour.visible']);
  assert.deepEqual(result.skipped.map((step) => step.key), ['tour.hidden', 'tour.already-complete']);
  assert.deepEqual(updates, ['tour.hidden']);
});

test('a page the person may not open has no guide, which is not a failure to report', () => {
  assert.equal(isNoGuideForThisPage({ response: { status: 403 } }), true);
  assert.equal(isNoGuideForThisPage({ response: { status: 404 } }), true);
  assert.equal(isNoGuideForThisPage({ response: { status: 500 } }), false);
  assert.equal(isNoGuideForThisPage(new Error('network')), false);
});
