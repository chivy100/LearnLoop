/**
 * Organization learning pulses are Learner-only. Mirrors `requiredOrgRoles` in the backend
 * learning-pulse service, which remains the authority; this only decides what the UI offers.
 * Personal pulses need no organization role.
 */
export function canUseOrganizationPulses(roles = []) {
  return Array.isArray(roles) && roles.some((role) => String(role).toLowerCase() === 'learner');
}
