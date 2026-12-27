// Mirrors backend/src/modules/trust-governance/role-policy.js; tests/role-policy.test.js keeps them equal.
export const ORG_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'employer', 'org_admin']);

const INTERNAL_ORG_ROLES = Object.freeze(['learner', 'instructor', 'mentor', 'org_admin']);

/** Someone inside the organization; an employer is an outside partner. */
export function hasInternalOrgRole(roles = []) {
  return roles.some((role) => INTERNAL_ORG_ROLES.includes(String(role).toLowerCase()));
}

export function isAllowedOrgRoleSet(roles = []) {
  const set = new Set(roles);
  if (set.size <= 1) return true;
  return set.size === 2 && set.has('instructor') && set.has('mentor');
}

/** Ticking a role that cannot sit beside the others replaces them, so the form never holds a refused set. */
export function nextRoleSelection(current, role, checked) {
  if (!checked) return current.filter((item) => item !== role);
  const combined = [...current.filter((item) => item !== role), role];
  return isAllowedOrgRoleSet(combined) ? combined : [role];
}
