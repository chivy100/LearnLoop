import { AppError } from '../../shared/errors/app-error.js';
import { codeFromName, nameKey } from '../../shared/text-key.js';

/**
 * What a proposed change to the catalogue must satisfy, checked when it is sent and again when it is approved.
 * The catalogue passed in includes retired entries.
 */
const invalid = (message) => new AppError({ statusCode: 422, code: 'VALIDATION_ERROR', message });
const gone = () => new AppError({ statusCode: 422, code: 'INVALID_REFERENCE', message: 'The selected taxonomy entry is unavailable' });
const exists = (issue, name) => new AppError({
  statusCode: 409,
  code: 'TAXONOMY_TERM_EXISTS',
  message: 'This name or code is already in the catalogue',
  details: [{ field: 'proposedTerm', issue, message: String(name) }],
});

const entry = (items, id, status) => {
  const found = items.find((item) => item.id === id && (!status || item.status === status));
  if (!found) throw gone();
  return found;
};

/** Where a name is already used among the skills and their alternative names, or among the roles. */
function assertNameFree(catalog, family, term, exceptId = null) {
  const key = nameKey(term);
  const items = family === 'role' ? catalog.roles : catalog.skills;
  const label = family === 'role' ? 'ROLE' : 'SKILL';
  const same = items.find((item) => item.id !== exceptId && (nameKey(item.name) === key || nameKey(item.code) === key));
  if (same) throw exists(same.status === 'active' ? label : `${label}_RETIRED`, same.name);
  if (family === 'skill') {
    const alias = catalog.aliases.find((item) => item.canonicalSkillId !== exceptId && nameKey(item.alias) === key);
    if (alias) throw exists('ALIAS', catalog.skills.find((skill) => skill.id === alias.canonicalSkillId)?.name ?? alias.alias);
  }
}

/** The code of a new entry: the one given, or one made from the name and numbered until it is free. */
function newCode(items, term, given) {
  const taken = new Set(items.map((item) => item.code));
  if (given) {
    const owner = items.find((item) => item.code === given);
    if (owner) throw exists('CODE', owner.name);
    return given;
  }
  const base = codeFromName(term, 76);
  if (!base) throw new AppError({ statusCode: 422, code: 'TAXONOMY_CODE_REQUIRED', message: 'A code cannot be made from this name; enter one' });
  let code = base;
  for (let number = 2; taken.has(code); number += 1) code = `${base}-${number}`;
  return code;
}

/**
 * Returns what to store: the label shown in the queue, the entries it points at and the change itself.
 */
export function planProposal(catalog, value) {
  const plan = (term, targetRoleId = null, targetSkillId = null, change = {}) => ({ term: [...term].slice(0, 150).join(''), targetRoleId, targetSkillId, change });
  switch (value.proposalKind) {
    case 'new_skill': {
      assertNameFree(catalog, 'skill', value.proposedTerm);
      return plan(value.proposedTerm, null, null, { code: newCode(catalog.skills, value.proposedTerm, value.code), category: value.category || null });
    }
    case 'new_role': {
      assertNameFree(catalog, 'role', value.proposedTerm);
      return plan(value.proposedTerm, null, null, { code: newCode(catalog.roles, value.proposedTerm, value.code), domainTrack: value.domainTrack ?? null });
    }
    case 'alias_to_skill': {
      entry(catalog.skills, value.targetSkillId, 'active');
      assertNameFree(catalog, 'skill', value.proposedTerm);
      return plan(value.proposedTerm, null, value.targetSkillId);
    }
    case 'edit_role': {
      const role = entry(catalog.roles, value.targetRoleId, 'active');
      if (role.name === value.name && role.domainTrack === value.domainTrack) throw invalid('Nothing would change');
      if (nameKey(value.name) !== nameKey(role.name)) assertNameFree(catalog, 'role', value.name, role.id);
      return plan(role.name, role.id, null, { name: value.name, domainTrack: value.domainTrack, before: { name: role.name, domainTrack: role.domainTrack } });
    }
    case 'edit_skill': {
      const skill = entry(catalog.skills, value.targetSkillId, 'active');
      const category = value.category || null;
      if (skill.name === value.name && (skill.category ?? null) === category) throw invalid('Nothing would change');
      if (nameKey(value.name) !== nameKey(skill.name)) assertNameFree(catalog, 'skill', value.name, skill.id);
      return plan(skill.name, null, skill.id, { name: value.name, category, before: { name: skill.name, category: skill.category ?? null } });
    }
    case 'retire_role':
    case 'retire_skill': {
      const isRole = value.proposalKind === 'retire_role';
      const items = isRole ? catalog.roles : catalog.skills;
      const item = entry(items, isRole ? value.targetRoleId : value.targetSkillId, 'active');
      const replacementId = value.replacementId ?? null;
      if (replacementId === item.id) throw invalid('Replacement must be a different entry');
      const replacement = replacementId ? entry(items, replacementId, 'active') : null;
      return plan(item.name, isRole ? item.id : null, isRole ? null : item.id, { replacementId, replacementName: replacement?.name ?? null });
    }
    case 'restore_role':
    case 'restore_skill': {
      const isRole = value.proposalKind === 'restore_role';
      const item = entry(isRole ? catalog.roles : catalog.skills, isRole ? value.targetRoleId : value.targetSkillId, 'deprecated');
      return plan(item.name, isRole ? item.id : null, isRole ? null : item.id);
    }
    case 'remove_alias': {
      const alias = catalog.aliases.find((item) => item.id === value.aliasId);
      if (!alias) throw gone();
      const skill = entry(catalog.skills, alias.canonicalSkillId);
      return plan(alias.alias, null, skill.id, { aliasId: alias.id });
    }
    case 'add_requirement':
    case 'remove_requirement': {
      const adding = value.proposalKind === 'add_requirement';
      const role = entry(catalog.roles, value.targetRoleId, adding ? 'active' : undefined);
      const skill = entry(catalog.skills, value.targetSkillId, adding ? 'active' : undefined);
      const linked = catalog.requirements.some((item) => item.canonicalRoleId === role.id && item.canonicalSkillId === skill.id);
      if (adding && linked) throw exists('REQUIREMENT', `${role.name} – ${skill.name}`);
      if (!adding && !linked) throw gone();
      return plan(`${role.name} – ${skill.name}`, role.id, skill.id, adding ? { importanceTier: value.importanceTier, weightPct: value.weightPct } : {});
    }
    default:
      throw invalid('The proposal kind is invalid');
  }
}

/** Two pending proposals collide when they add the same name or change the same thing. */
export function subjectKey({ proposalKind, term, targetRoleId, targetSkillId, change }) {
  if (['new_skill', 'alias_to_skill'].includes(proposalKind)) return `skill-name:${nameKey(term)}`;
  if (proposalKind === 'new_role') return `role-name:${nameKey(term)}`;
  if (proposalKind === 'remove_alias') return `alias:${change?.aliasId}`;
  if (proposalKind.endsWith('requirement')) return `requirement:${targetRoleId}:${targetSkillId}`;
  return `entry:${targetRoleId ?? ''}:${targetSkillId ?? ''}`;
}
