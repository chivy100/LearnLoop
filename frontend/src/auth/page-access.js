import { getEducationCapabilities } from '../api/education-model.js';
import { canUseOrganizationPulses } from '../api/learning-pulse-access.js';

const has = (...wanted) => (roles) => wanted.some((role) => roles.includes(role));

/**
 * Who may open each organization page. The menu and the page gate both read this list, so a page can
 * never be offered to someone who is then refused, or the other way round. The server decides for real.
 */
export const ORG_PAGES = Object.freeze({
  pulses: { path: /^\/support\/pulses$/, roles: ['learner'], allows: canUseOrganizationPulses },
  feedback: { path: /^\/support\/feedback(\/|$)/, roles: ['learner'] },
  cases: { path: /^\/support\/cases(\/|$)/, roles: ['instructor', 'mentor', 'org_admin'] },
  // Only an instructor can be assigned to a class, and a review needs that assignment.
  evidence: { path: /^\/reviews\/evidence$/, roles: ['instructor'] },
  journals: { path: /^\/shared-journals(\/|$)/, roles: ['instructor', 'mentor'] },
  analytics: { path: /^\/education\/(analytics|reports)$/, roles: ['org_admin', 'instructor', 'employer'], allows: (roles) => getEducationCapabilities(roles).canViewAnalytics },
  improvements: { path: /^\/education\/you-said-we-did$/, roles: ['learner', 'instructor', 'mentor', 'employer', 'org_admin'], allows: (roles) => getEducationCapabilities(roles).canViewYswd },
  // Staff, and anyone put in charge of a proposal.
  proposals: { path: /^\/education\/proposals$/, roles: ['learner', 'instructor', 'mentor', 'org_admin'], allows: (roles) => roles.some((role) => ['learner', 'instructor', 'mentor', 'org_admin'].includes(role)) },
  admin: { path: /^\/admin(\/|$)/, roles: ['org_admin'] },
});

const roleList = (roles) => (roles ?? []).map((role) => String(role).toLowerCase());

export function mayOpenOrgPage(page, roles) {
  const { allows, roles: wanted } = ORG_PAGES[page];
  return (allows ?? has(...wanted))(roleList(roles));
}

const SHARE_NEEDED = Object.freeze({ analytics: 'ORG_COMPARABLE_COHORT_PULSE', improvements: 'ORG_PUBLISHED_OUTCOMES' });

/**
 * Whether the menu and the home page offer this organization page. An employer reads it only once the
 * organization shared it with them; the address itself still opens and says so.
 */
export function offersOrgPage(page, context) {
  const roles = roleList(context?.roles);
  if (!mayOpenOrgPage(page, roles)) return false;
  const code = SHARE_NEEDED[page];
  const employerOnlyHere = roles.includes('employer') && !roles.some((role) => ['learner', 'instructor', 'mentor', 'org_admin'].includes(role));
  if (!code || !employerOnlyHere || !Array.isArray(context.sharedItems)) return true;
  return context.sharedItems.includes(code);
}

/**
 * Null when the page may be opened. Otherwise why not: `reason` is 'role', 'not_member' or
 * 'org_unavailable' (then `organization` says which one), and `roles` lists the roles the page is for.
 */
export function pageRefusal(pathname, { platformRoles, orgContexts } = {}) {
  const path = pathname.replace(/\/+$/, '');
  if (path.startsWith('/platform-admin/')) {
    const role = path === '/platform-admin/moderation' ? 'platform_moderator' : 'platform_admin';
    return roleList(platformRoles).includes(role) ? null : { reason: 'role', roles: [role] };
  }
  const match = /^\/orgs\/([^/]+)(\/.*)$/.exec(path);
  if (!match) return null;
  let organizationId = match[1];
  try { organizationId = decodeURIComponent(organizationId); } catch { /* an unreadable address matches no organization */ }
  const context = (orgContexts ?? []).find((item) => item.organizationPublicId === organizationId);
  if (!context) return { reason: 'not_member', roles: [] };
  if (context.organizationStatus && String(context.organizationStatus).toLowerCase() !== 'approved') return { reason: 'org_unavailable', roles: [], organization: { name: context.name, status: String(context.organizationStatus).toLowerCase() } };
  const page = Object.keys(ORG_PAGES).find((name) => ORG_PAGES[name].path.test(match[2]));
  if (!page || mayOpenOrgPage(page, context.roles)) return null;
  return { reason: 'role', roles: ORG_PAGES[page].roles };
}
