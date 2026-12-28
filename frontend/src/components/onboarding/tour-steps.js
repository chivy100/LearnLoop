import { t } from '../../i18n/locale.js';

export function findTourAnchor(anchor, root = globalThis.document) {
  if (!anchor || !root?.querySelectorAll) return null;
  return [...root.querySelectorAll('[data-tour-anchor]')].find((element) => {
    if (element.getAttribute('data-tour-anchor') !== anchor || !element.isConnected) return false;
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = globalThis.getComputedStyle?.(element);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) return false;
    return !element.getClientRects || element.getClientRects().length > 0;
  }) || null;
}

/** The heading of the page being shown, used when a step's menu entry is not on screen. */
export function findPageHeading(root = globalThis.document) {
  return root?.querySelector?.('#noi-dung h1') ?? null;
}

export function resolveOnboardingRoute(routePath, organizationPublicId = null, groupPublicId = null) {
  if (!routePath || typeof routePath !== 'string') return null;
  let resolved = routePath;
  if (resolved.includes(':orgId')) {
    if (!organizationPublicId) return null;
    resolved = resolved.replace(':orgId', encodeURIComponent(organizationPublicId));
  }
  if (resolved.includes(':groupId')) {
    if (!groupPublicId) return null;
    resolved = resolved.replace(':groupId', encodeURIComponent(groupPublicId));
  }
  return resolved;
}

export async function waitForTourAnchor(
  anchor,
  { timeoutMs = 1200, intervalMs = 80, finder = findTourAnchor } = {},
) {
  if (!anchor) return null;
  const started = Date.now();
  while (Date.now() - started <= timeoutMs) {
    const el = finder(anchor);
    if (el) return el;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return finder(anchor);
}

export function groupTourSections(tourSteps = []) {
  const sections = [];
  const byKey = new Map();
  tourSteps.forEach((step, index) => {
    const key = step.section || 'modules';
    const label = step.sectionLabel || t('Hướng dẫn');
    if (!byKey.has(key)) {
      const group = { key, label, firstIndex: index, stepCount: 0 };
      byKey.set(key, group);
      sections.push(group);
    }
    byKey.get(key).stepCount += 1;
  });
  return sections;
}

export function findResumeIndex(tourSteps = [], resumeStepKey = null) {
  if (!Array.isArray(tourSteps) || tourSteps.length === 0) return 0;
  if (resumeStepKey) {
    const idx = tourSteps.findIndex((step) => step.key === resumeStepKey);
    if (idx >= 0) return idx;
  }
  const firstIncomplete = tourSteps.findIndex((step) => !['completed', 'skipped'].includes(step.progressStatus));
  return firstIncomplete >= 0 ? firstIncomplete : 0;
}

/** The server offers no guide for a page the person may not open; there is nothing to retry. */
export function isNoGuideForThisPage(error) {
  return [403, 404].includes(error?.response?.status);
}

export async function prepareTourSteps(steps, isAnchorAvailable, onSkipUnavailable) {
  const available = [];
  const skipped = [];
  for (const step of steps) {
    if (step.anchor && isAnchorAvailable(step.anchor)) {
      available.push(step);
      continue;
    }
    skipped.push(step);
    if (!['completed', 'skipped'].includes(step.progressStatus) && typeof onSkipUnavailable === 'function') {
      await onSkipUnavailable(step.key);
    }
  }
  return Object.freeze({ available: Object.freeze(available), skipped: Object.freeze(skipped) });
}
