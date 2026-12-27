import { classifyItRole } from './providers/provider-contract.js';

/**
 * Matches the role and skill text of a CSV row with the taxonomy a Platform Admin approved.
 * Only exact names, codes and aliases count for skills, so a one-letter skill such as C or R is
 * recognised as a list item and never guessed from a sentence. Nothing is added to the taxonomy.
 */
const MAX_ROLE_LENGTH = 150;
const MAX_SKILLS_LENGTH = 2000;
const key = (value) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

export function hasImportTaxonomyText(mapped) {
  return key(mapped?.role) !== '' || key(mapped?.skills_raw) !== '';
}

export function importTaxonomyErrors(mapped) {
  return [['role', MAX_ROLE_LENGTH], ['skills_raw', MAX_SKILLS_LENGTH]]
    .filter(([field, limit]) => typeof mapped?.[field] === 'string' && [...mapped[field].trim()].length > limit)
    .map(([field, limit]) => ({ code: 'FIELD_TOO_LONG', field, issue: 'FIELD_TOO_LONG', message: `Field exceeds ${limit} characters` }));
}

/** A list written with commas, semicolons, vertical bars or line breaks; repeated items count once. */
export function splitSkillList(value) {
  const items = new Map();
  for (const part of String(value ?? '').split(/[,;|\r\n]+/u)) {
    const text = part.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    if (text && !items.has(key(text))) items.set(key(text), text);
  }
  return [...items.values()];
}

export function buildImportTaxonomyResolver({ roles = [], skillTerms = [] } = {}) {
  const roleByCode = new Map();
  const roleByName = new Map();
  for (const role of roles) {
    if (!roleByCode.has(key(role.code))) roleByCode.set(key(role.code), role);
    if (!roleByName.has(key(role.name))) roleByName.set(key(role.name), role);
  }
  const skillByTerm = new Map();
  for (const skill of skillTerms) {
    if (!skillByTerm.has(key(skill.term))) skillByTerm.set(key(skill.term), { id: String(skill.id), name: skill.name });
  }
  const findRole = (code, name) => roleByCode.get(key(code)) ?? roleByName.get(key(name)) ?? null;

  return (mapped) => {
    const warnings = [];
    const roleText = String(mapped?.role ?? '').trim();
    let role = null;
    if (roleText) {
      role = findRole(roleText, roleText);
      if (!role) {
        // The same title rules the provider sync uses ("SRE", "Backend Developer"), for roles that exist.
        const rule = classifyItRole(roleText);
        if (rule.isItRole) role = findRole(rule.roleCode, rule.roleName);
      }
      if (!role) {
        warnings.push({ code: 'ROLE_NOT_RECOGNIZED', field: 'role', values: [roleText], message: 'The role is not in the taxonomy; the posting is imported without a role' });
      }
    }
    const skills = new Map();
    const unknown = [];
    for (const item of splitSkillList(mapped?.skills_raw)) {
      const skill = skillByTerm.get(key(item));
      if (skill) skills.set(skill.id, skill);
      else unknown.push(item);
    }
    if (unknown.length > 0) {
      warnings.push({ code: 'SKILLS_NOT_RECOGNIZED', field: 'skills_raw', values: unknown, message: 'Some skills are not in the taxonomy; the posting is imported without them' });
    }
    return {
      taxonomy: {
        role: role ? { id: String(role.id), name: role.name, domainTrack: role.domainTrack ?? null } : null,
        skills: [...skills.values()],
      },
      warnings,
    };
  };
}

/** Figures for the market report made from one committed import; every skill count is one per posting. */
export function buildImportReport(rows, { sourceKind, collectedDates, collectedRange }) {
  const skillCounts = new Map();
  const trackCounts = {};
  const levelCounts = {};
  let freshnessUnknownCount = 0;
  for (const row of rows) {
    for (const skill of row.taxonomy?.skills ?? []) skillCounts.set(skill.name, (skillCounts.get(skill.name) ?? 0) + 1);
    const track = row.taxonomy?.role?.domainTrack;
    if (track) trackCounts[track] = (trackCounts[track] ?? 0) + 1;
    const level = row.mapped.level || 'unspecified';
    levelCounts[level] = (levelCounts[level] ?? 0) + 1;
    if (!row.mapped.source_published_at) freshnessUnknownCount += 1;
  }
  const dates = [...collectedDates].sort();
  return {
    periodStart: dates[0],
    periodEnd: dates.at(-1),
    sampleSize: rows.length,
    freshnessUnknownCount,
    snapshot: {
      dataMode: sourceKind,
      dataOrigin: 'csv_import',
      syntheticMixed: false,
      topMetrics: [...skillCounts]
        .map(([label, count]) => ({ label, count, ratioPct: ((count / rows.length) * 100).toFixed(1) }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
        .slice(0, 12),
      trackCounts,
      levelCounts,
      collectedRange,
    },
  };
}
