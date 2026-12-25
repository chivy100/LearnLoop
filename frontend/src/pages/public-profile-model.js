import { t } from '../i18n/locale.js';
/**
 * Strictly allowlist public profile fields for (/profiles/:publicUserRef).
 * Never forwards email, private skills, evidence links, goals, roadmaps, or journals.
 */
export function extractPublicProfileFields(dto) {
  if (!dto || typeof dto !== 'object') return null;
  const displayName = typeof dto.displayName === 'string' && dto.displayName.trim()
    ? dto.displayName.trim()
    : t('Thành viên cộng đồng');
  const headline = typeof dto.headline === 'string' && dto.headline.trim()
    ? dto.headline.trim()
    : null;
  const bio = typeof dto.bio === 'string' && dto.bio.trim()
    ? dto.bio.trim()
    : null;
  return Object.freeze({ displayName, headline, bio });
}

/**
 * Pure filter helper for Public IT Taxonomy (/market/taxonomy).
 */
export function filterPublicTaxonomy(catalog, { query = '', track = 'all' } = {}) {
  const safeCatalog = catalog && typeof catalog === 'object' ? catalog : {};
  const q = String(query ?? '').trim().toLowerCase();
  const normalizedTrack = String(track ?? 'all').trim();

  const roles = (Array.isArray(safeCatalog.roles) ? safeCatalog.roles : []).filter((role) => {
    const matchesTrack = normalizedTrack === 'all' || role.domainTrack === normalizedTrack;
    const matchesQuery = !q || `${role.name ?? ''} ${role.code ?? ''} ${role.domainTrack ?? ''}`.toLowerCase().includes(q);
    return matchesTrack && matchesQuery;
  });

  const skills = (Array.isArray(safeCatalog.skills) ? safeCatalog.skills : []).filter((skill) => (
    !q || `${skill.name ?? ''} ${skill.code ?? ''} ${skill.category ?? ''}`.toLowerCase().includes(q)
  ));

  const visibleSkillIds = new Set(skills.map((skill) => String(skill.id)));
  const aliases = (Array.isArray(safeCatalog.aliases) ? safeCatalog.aliases : []).filter((alias) => {
    const matchesQuery = !q || `${alias.alias ?? ''} ${alias.normalized ?? ''}`.toLowerCase().includes(q);
    return matchesQuery || visibleSkillIds.has(String(alias.canonicalSkillId));
  });

  return { roles, skills, aliases };
}
