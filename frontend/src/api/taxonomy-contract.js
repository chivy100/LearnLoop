export function validatePublicTaxonomy(payload) {
  if (!payload || !Array.isArray(payload.roles) || !Array.isArray(payload.skills)
    || !Array.isArray(payload.aliases) || !Array.isArray(payload.requirements)) {
    throw new TypeError('Canonical taxonomy response is invalid.');
  }
  const roles = payload.roles.filter((role) => role?.status === 'active');
  if (roles.some((role) => typeof role.id !== 'string' || !/^[1-9]\d{0,19}$/u.test(role.id)
    || typeof role.code !== 'string' || typeof role.name !== 'string' || typeof role.domainTrack !== 'string')) {
    throw new TypeError('Canonical taxonomy role is invalid.');
  }
  return roles;
}
